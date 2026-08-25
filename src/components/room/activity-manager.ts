import { useRef, useCallback } from 'react'
import * as THREE from 'three'
import type { RoomStore } from './room-state'
import type { Activity, Station, RoomEventType } from './types'
import { EVENT_ACTIVITY_MAP, STATIONS } from './constants'
import type { WalkingControllerHandle } from './walking-controller'
import { getWorkspaceSnapshot } from '../../lib/workspace-state'
import { phaseToRoomEvent } from './workspace-sync'

// ───────────────────────────────────────────────────────────────────
// ActivityManager — drives character activities from real workspace state.
//
// The manager:
//   1. Reads WorkspaceState (src/lib/workspace-state.ts) — the shared,
//      poll-driven view of what Golem HQ is actually doing. It runs no
//      fetches of its own; the store polls /api/agency, /api/missions and
//      /api/activity/recent exactly once for every consumer.
//   2. Maps the derived phase (idle/thinking/planning/coding/running/
//      waiting/success/error) onto room events via phaseToRoomEvent().
//   3. When an activity requires a different station, commands the walking
//      controller to walk there first, then transitions.
//   4. Honors an entry seed (seedEntry): a "See Golem" handoff carries the
//      opening surface's run state. The seed holds the working pose only
//      while real data has nothing stronger to say (derived idle) and only
//      until its TTL expires — reality always wins eventually, and a real
//      derived error beats the seed immediately.
//   5. Never hardcodes animation logic — it only sets the activity and
//      station; the character component interprets the pose.
// ───────────────────────────────────────────────────────────────────

/** How long a See-Golem entry seed can hold off a derived idle, in seconds. */
const ENTRY_SEED_SECONDS = 90

export interface ActivityManagerHandle {
  /** Dispatch a room event directly. */
  dispatch: (eventType: RoomEventType) => void
  /** Per-frame update — call from useFrame. */
  tick: (delta: number) => void
  /**
   * Seed the manager with the entry context of a "See Golem" handoff
   * (?from=&state=working). Holds that event against a derived idle until
   * the TTL lapses; any non-idle or error derivation overrides it sooner.
   */
  seedEntry: (eventType: RoomEventType, seconds?: number) => void
}

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

/**
 * Applies one derived phase through the event pipeline. A fresh entry seed
 * keeps the worker visibly busy when reality reads idle but the referring
 * surface just said otherwise (usage-log lag); everything else defers to
 * the derived phase.
 */
function resolveEvent(
  phase: ReturnType<typeof getWorkspaceSnapshot>['phase'],
  seed: { event: RoomEventType; until: number } | null,
): RoomEventType {
  const now = Date.now()
  if (phase === 'error') return 'system.error'
  const seedLive = seed && seed.until > now ? seed : null
  if (phase === 'idle' && seedLive) return seedLive.event
  return phaseToRoomEvent(phase)
}

export function useActivityManager(
  store: RoomStore,
  walker: WalkingControllerHandle,
): ActivityManagerHandle {
  const transitionCooldownRef = useRef(0)
  const pendingActivityRef = useRef<{ activity: Activity; stationId: string } | null>(null)
  const appliedVersionRef = useRef(-1)
  const seedRef = useRef<{ event: RoomEventType; until: number } | null>(null)

  // ── Event dispatch ──────────────────────────────────────────────
  /* eslint-disable react-hooks/immutability */
  const dispatch = useCallback((eventType: RoomEventType) => {
    store.dispatchEvent(eventType)

    const mapping = EVENT_ACTIVITY_MAP[eventType]
    if (!mapping) return

    const targetActivity = mapping.activity
    const targetStationId = mapping.station ?? null
    const currentStationId = store.character.stationId

    // Cooldown — don't transition too rapidly
    if (transitionCooldownRef.current > 0) return

    // If we're already doing this activity at this station, skip
    if (
      store.character.activity === targetActivity &&
      currentStationId === targetStationId
    ) return

    // If the target station is different, walk there first
    if (targetStationId && targetStationId !== currentStationId) {
      const station = STATIONS.find((s) => s.id === targetStationId)
      if (station) {
        pendingActivityRef.current = { activity: targetActivity, stationId: targetStationId }
        store.character.targetStationId = targetStationId
        store.character.pendingActivity = targetActivity
        // Arrival applies whatever is CURRENTLY pending — a newer dispatch
        // during the walk overwrites the ref, so this closure never applies
        // a stale intent.
        const onArrive = () => {
          if (pendingActivityRef.current) {
            const { activity, stationId } = pendingActivityRef.current
            store.setActivity(activity, stationId)
            pendingActivityRef.current = null
            transitionCooldownRef.current = 2
          }
        }
        // walker.walkTo() REJECTS while a walk is already active. Rapid state
        // changes hit this constantly; ignoring the return value left the old
        // walk's callback free to apply the new activity at the OLD station's
        // position. A rejected request is a redirect: drop the superseded
        // walk and start the new one.
        if (!walker.walkTo(station.standPosition, onArrive)) {
          walker.stop()
          walker.walkTo(station.standPosition, onArrive)
        }
      }
    } else {
      // Same station — just switch activity
      store.setActivity(targetActivity, targetStationId ?? currentStationId)
      transitionCooldownRef.current = 2
    }
  }, [store, walker])

  // ── Entry seeding ───────────────────────────────────────────────
  const seedEntry = useCallback((eventType: RoomEventType, seconds: number = ENTRY_SEED_SECONDS) => {
    seedRef.current = { event: eventType, until: Date.now() + seconds * 1000 }
    appliedVersionRef.current = -1 // force re-apply so the seed takes effect now
  }, [])

  // ── Per-frame tick ──────────────────────────────────────────────
  const tick = useCallback((delta: number) => {
    // Cooldown
    if (transitionCooldownRef.current > 0) {
      transitionCooldownRef.current -= delta
    }

    // Store tick (advances activity timer)
    store.tick(delta)

    // Reflect workspace state. Cheap per frame: one snapshot read plus a
    // version compare; dispatch() itself no-ops on unchanged activities.
    const snap = getWorkspaceSnapshot()
    if (!snap.ready || snap.version === appliedVersionRef.current) return
    appliedVersionRef.current = snap.version

    // Expired seeds drop out here without a timer.
    if (seedRef.current && seedRef.current.until <= Date.now()) seedRef.current = null

    dispatch(resolveEvent(snap.phase, seedRef.current))
  }, [store, dispatch])

  return {
    dispatch,
    tick,
    seedEntry,
  }
}

// ── Station helpers ────────────────────────────────────────────────

/** Find a station by ID. */
export function getStation(stationId: string): Station | undefined {
  return STATIONS.find((s) => s.id === stationId)
}

/** Pick a random station that supports a given activity. */
export function pickStationForActivity(activity: Activity): Station | null {
  const candidates = STATIONS.filter((s) => s.activities.includes(activity))
  if (candidates.length === 0) return null
  return pickRandom(candidates)
}

/** Pick a random different station to wander to. */
export function pickRandomStation(currentStationId: string): Station | null {
  const candidates = STATIONS.filter((s) => s.id !== currentStationId)
  if (candidates.length === 0) return null
  return pickRandom(candidates)
}

/** Get the stand position for a station. */
export function getStationStandPosition(stationId: string): THREE.Vector3 | null {
  const station = getStation(stationId)
  if (!station) return null
  return new THREE.Vector3(...station.standPosition)
}
