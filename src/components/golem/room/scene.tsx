'use client'

import { Suspense, useEffect, useRef, useState, useCallback } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { AdaptiveDpr, AdaptiveEvents, PerformanceMonitor } from '@react-three/drei'
import { Lighting } from './lighting'
import { CameraRig, type CameraHandle } from './camera'
import { Furniture } from './furniture'
import { CharacterController } from './character'
import { LoadingScreen } from './atelier-loading'
import { RoomOverlay } from './room-overlay'
import { EnvironmentLife } from './environment-life'
import { useRoomState, useActivitySnapshot } from './room-state'
import { useActivityManager } from './activity-manager'
import { OFFICE_ROOM, WORKER_GRID } from './constants'
import type { FocusTarget } from './types'
import type { WorkerState } from './workers'

const GOLEM_HQ_POLL_MS = 20000

/**
 * Scene — the 3D scene assembled inside a Canvas.
 *
 * Multi-worker port for the Golem HQ relocation. The original Scene drove
 * ONE character from the Enry /api/activity/recent feed. This Scene renders
 * ONE CharacterController per real Golem agent (from /api/golem-hq) laid out
 * on a grid, each reading its own slot in the shared RoomState. The activity
 * manager reconciles the store to the real per-agent derivation every tick;
 * the click HUD + speech bubbles pull real mission_events context. Nothing
 * is fabricated — idle agents stay idle, failed agents show real error text
 * until the server-side 30-min TTL clears it.
 *
 * Systems (non-visual, drive the characters):
 *   - RoomState: central multi-worker store, no re-renders
 *   - ActivityManager: real WorkerState[] → store reconciliation
 *   - WalkingController: reusable movement system (one per character)
 */
export function Scene() {
  const cameraRef = useRef<CameraHandle>(null)
  const [focusedTarget, setFocusedTarget] = useState<string | null>(null)
  const [dpr, setDpr] = useState(1.5)

  const store = useRoomState()
  const activityManager = useActivityManager(store)

  // ── Real Golem state: one worker per real agent ────────────────
  const [workers, setWorkers] = useState<WorkerState[]>([])
  const workersRef = useRef<WorkerState[]>([])
  const [hudWorkerId, setHudWorkerId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = () => {
      fetch('/api/golem-hq')
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { workers?: WorkerState[] } | null) => {
          if (cancelled || !data?.workers) return
          workersRef.current = data.workers
          setWorkers(data.workers)
          // Reconcile the store to the real snapshot on every poll.
          activityManager.syncWorkers(data.workers)
        })
        .catch(() => { /* request failed — keep last real state, never fabricate */ })
    }
    load()
    const id = setInterval(load, GOLEM_HQ_POLL_MS)
    return () => { cancelled = true; clearInterval(id) }
  }, [activityManager])

  // ── Per-worker mini-HUD (opened by clicking a character) ───────
  const [elapsed, setElapsed] = useState(0)
  const hudWorker = workers.find((w) => w.id === hudWorkerId) ?? null
  // Always subscribe (rules of hooks); only surface the label when a HUD
  // is open so the snapshot drives the live state text.
  const hudSnapshot = useActivitySnapshot(store, hudWorkerId ?? '__none__')
  const hudActivityLabel = hudWorkerId ? hudSnapshot.label : null
  useEffect(() => {
    if (!hudWorkerId) return
    const id = setInterval(
      () => setElapsed((store.workers[hudWorkerId]?.activityElapsed) ?? 0),
      1000,
    )
    return () => clearInterval(id)
  }, [hudWorkerId, store])

  const handleCharacterClick = useCallback((id: string) => {
    setElapsed((store.workers[id]?.activityElapsed) ?? 0)
    setHudWorkerId((prev) => (prev === id ? null : id))
  }, [store])

  const handleReset = useCallback(() => {
    cameraRef.current?.reset()
    cameraRef.current?.followTarget(null)
    setFocusedTarget(null)
  }, [])

  const handleFocus = useCallback((target: FocusTarget) => {
    cameraRef.current?.focusOn(target)
    setFocusedTarget(target.id)
  }, [])

  return (
    <div className="relative h-screen w-full">
      <Canvas
        shadows
        dpr={dpr}
        gl={{
          antialias: true,
          alpha: false,
          powerPreference: 'high-performance',
        }}
        onCreated={({ gl }) => {
          gl.toneMappingExposure = 1.25
        }}
        camera={{
          position: OFFICE_ROOM.cameraInitial,
          fov: 45,
          near: 0.1,
          far: 100,
        }}
      >
        <PerformanceMonitor
          onIncline={() => setDpr(1.5)}
          onDecline={() => setDpr(1.0)}
        />
        <AdaptiveDpr pixelated />
        <AdaptiveEvents />

        <color attach="background" args={['#0c0f11']} />
        <fog attach="fog" args={['#0c0f11', 18, 45]} />

        <Suspense fallback={null}>
          <Lighting room={OFFICE_ROOM} />
          <CameraRig
            ref={cameraRef}
            initialPosition={OFFICE_ROOM.cameraInitial}
            target={OFFICE_ROOM.cameraTarget}
          />
          <Furniture />
          <EnvironmentLife />

          {/* One real Golem worker per character, laid out on a grid. */}
          {workers.map((w, i) => (
            <CharacterController
              key={w.id}
              store={store}
              workerId={w.id}
              worker={w}
              spawnPosition={WORKER_GRID[i % WORKER_GRID.length]}
              onCharacterClick={() => handleCharacterClick(w.id)}
            />
          ))}

          <ActivityTicker activityManager={activityManager} />
        </Suspense>
      </Canvas>

      {hudWorker && (
        <WorkerHudPanel
          worker={hudWorker}
          activityLabel={hudActivityLabel || 'idle'}
          elapsed={elapsed}
          onClose={() => setHudWorkerId(null)}
        />
      )}

      <RoomOverlay
        room={OFFICE_ROOM}
        focusedTarget={focusedTarget}
        onReset={handleReset}
        onFocus={handleFocus}
        workerCount={workers.length}
      />

      <Suspense fallback={<LoadingScreen />}>
        <SceneReady />
      </Suspense>
    </div>
  )
}

function ActivityTicker({ activityManager }: { activityManager: ReturnType<typeof useActivityManager> }) {
  useFrame((_, delta) => {
    activityManager.tick(delta)
  })
  return null
}

function SceneReady() {
  return null
}

function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const m = Math.floor(s / 60)
  return m > 0 ? `${m}m ${s % 60}s` : `${s}s`
}

function WorkerHudPanel({
  worker,
  activityLabel,
  elapsed,
  onClose,
}: {
  worker: WorkerState
  activityLabel: string
  elapsed: number
  onClose: () => void
}) {
  const lastSeen = worker.lastEventAt
    ? new Date(worker.lastEventAt).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'never'

  const rows: [string, string][] = [
    ['Name', worker.name],
    ['Layer', worker.layer === 1 ? 'Orchestrator' : worker.layer === 2 ? 'Builder' : 'Validator'],
    ['State', activityLabel],
    ['Last seen', lastSeen],
    ['Elapsed', formatElapsed(elapsed)],
  ]
  if (worker.detail) rows.push(['Detail', worker.detail])

  return (
    <div className="absolute right-6 top-20 z-20 min-w-[230px] rounded-lg border border-primary/30 bg-surface-secondary/90 p-3 font-mono text-[11px] backdrop-blur">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[9px] uppercase tracking-widest text-primary">Golem worker</span>
        <button
          onClick={onClose}
          aria-label="Close"
          className="px-1 text-xs leading-none text-muted-foreground transition-colors hover:text-foreground"
        >
          ×
        </button>
      </div>
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-start justify-between gap-4 py-0.5">
          <span className="flex-shrink-0 text-muted-foreground">{k}</span>
          <span className="max-w-[160px] truncate text-right text-foreground" title={v}>{v}</span>
        </div>
      ))}
      {worker.events.length > 0 && (
        <div className="mt-2 max-h-28 overflow-y-auto border-t border-border/50 pt-1">
          {worker.events.slice(0, 5).map((e, idx) => (
            <div key={idx} className="truncate py-0.5 text-[9px] text-muted-foreground/80">
              {e.type}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
