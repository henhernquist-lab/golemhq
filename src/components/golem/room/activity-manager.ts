import { useRef, useCallback } from 'react'
import * as THREE from 'three'
import type { RoomStore } from './room-state'
import type { Activity, Station } from './types'
import { STATIONS, GOLEM_ACTIVITY_MAP, LAYER_STATION } from './constants'
import type { WorkerState } from './workers'

// ───────────────────────────────────────────────────────────────────
// ActivityManager — drives each worker's RoomState from REAL Golem
// state (the /api/golem-hq payload), not the old Enry surface vocab.
//
// Ported for the Golem HQ relocation. The old manager polled
// /api/activity/recent (a usage_log feed) and mapped drive/cruise/chat
// modes onto room events. That coupling is gone. This manager receives
// the already-derived real WorkerState[] and, each tick, reconciles the
// store to match: idle / working / validating / error per worker. No
// fabricated transitions, no mocked timeline — if a worker has no real
// events it stays idle, and a real failure paints the error state
// (amber/red visor) until it auto-expires (handled server-side via
// ERROR_TTL_MS).
//
// Walking is owned by each CharacterController (it has its own walker);
// this manager only signals intent via the store's startWalk/finishWalk,
// so the per-worker movement stays isolated per character instance.
// ───────────────────────────────────────────────────────────────────

export interface ActivityManagerHandle {
  /** Reconcile the store to the latest real worker snapshot. */
  syncWorkers: (workers: WorkerState[]) => void
  /** Per-frame update — call from useFrame. */
  tick: (delta: number) => void
}

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

function stationFor(activity: Activity, layer: 1 | 2 | 3): string {
  // `activity` here is the Room's animation activity (already mapped from
  // the real Golem worker activity by GOLEM_ACTIVITY_MAP). Orchestrators
  // think at the whiteboard; builders type at the desk; validators inspect
  // at the monitor.
  if (activity === 'typing') return 'desk'
  if (activity === 'inspecting') return 'monitor'
  if (activity === 'error') return 'desk'
  if (activity === 'thinking') return LAYER_STATION[layer]
  return 'desk'
}

export function useActivityManager(
  store: RoomStore,
): ActivityManagerHandle {
  const pendingRef = useRef<Map<string, { activity: Activity; stationId: string }>>(new Map())
  const appliedRef = useRef<Map<string, Activity>>(new Map())
  const transitionCooldownRef = useRef<Map<string, number>>(new Map())
  const knownRef = useRef<Set<string>>(new Set())

  // ── Reconcile real worker snapshot into the store ──────────────
  // eslint-disable-next-line react-hooks/immutability
  const syncWorkers = useCallback((workers: WorkerState[]) => {
    for (const w of workers) {
      knownRef.current.add(w.id)
      store.ensure(w.id)
      const mapped = GOLEM_ACTIVITY_MAP[w.activity]?.activity ?? 'idle'
      const prev = appliedRef.current.get(w.id)
      // Only re-drive when the real state (or the worker set) changed.
      if (prev === mapped && store.workers[w.id]?.stationId === stationFor(mapped, w.layer)) {
        continue
      }
      appliedRef.current.set(w.id, mapped)

      const cooldown = transitionCooldownRef.current.get(w.id) ?? 0
      if (cooldown > 0) continue

      const targetStationId = stationFor(mapped, w.layer)
      const currentStationId = store.workers[w.id]?.stationId ?? null

      if (targetStationId && targetStationId !== currentStationId) {
        const station = STATIONS.find((s) => s.id === targetStationId)
        if (station) {
          pendingRef.current.set(w.id, { activity: mapped, stationId: targetStationId })
          // eslint-disable-next-line react-hooks/immutability
          store.workers[w.id].targetStationId = targetStationId
          // eslint-disable-next-line react-hooks/immutability
          store.workers[w.id].pendingActivity = mapped
          // Signal the walk; the worker's own CharacterController performs
          // the actual movement and calls finishWalk on arrival.
          store.startWalk(w.id, station.standPosition, () => {
            const pending = pendingRef.current.get(w.id)
            if (pending) {
              store.setActivity(w.id, pending.activity, pending.stationId)
              pendingRef.current.delete(w.id)
              transitionCooldownRef.current.set(w.id, 2)
            }
          })
        }
      } else {
        store.setActivity(w.id, mapped, targetStationId)
        transitionCooldownRef.current.set(w.id, 2)
      }
    }
  }, [store])

  // ── Per-frame tick ──────────────────────────────────────────────
  const tick = useCallback((delta: number) => {
    for (const id of knownRef.current) {
      const cooldown = transitionCooldownRef.current.get(id) ?? 0
      if (cooldown > 0) transitionCooldownRef.current.set(id, cooldown - delta)
      store.tick(id, delta)
    }
  }, [store])

  return { syncWorkers, tick }
}

// ── Station helpers (unchanged from the original Room contract) ────

export function getStation(stationId: string): Station | undefined {
  return STATIONS.find((s) => s.id === stationId)
}

export function pickStationForActivity(activity: Activity): Station | null {
  const candidates = STATIONS.filter((s) => s.activities.includes(activity))
  if (candidates.length === 0) return null
  return pickRandom(candidates)
}

export function pickRandomStation(currentStationId: string): Station | null {
  const candidates = STATIONS.filter((s) => s.id !== currentStationId)
  if (candidates.length === 0) return null
  return pickRandom(candidates)
}

export function getStationStandPosition(stationId: string): THREE.Vector3 | null {
  const station = getStation(stationId)
  if (!station) return null
  return new THREE.Vector3(...station.standPosition)
}
