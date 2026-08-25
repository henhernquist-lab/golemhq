'use client'

import { Component, Suspense, useEffect, useMemo, useRef, useState, useCallback, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Canvas, useFrame } from '@react-three/fiber'
import { AdaptiveDpr, AdaptiveEvents, Environment, Lightformer, PerformanceMonitor } from '@react-three/drei'
import { ArrowUpRight } from 'lucide-react'
import { Lighting } from './lighting'
import { CameraRig, type CameraHandle } from './camera'
import { Furniture } from './furniture'
import { CharacterController, type WorkerInfo } from './character'
import { ThoughtMonitorScreen } from './thought-monitor-screen'
import { ThoughtFloat } from './thought-float'
import { WorkerCrew } from './worker-crew'
import { LoadingScreen } from './atelier-loading'
import { RoomOverlay } from './room-overlay'
import { EnvironmentLife } from './environment-life'
import { ObjectHotspots, type HotspotHover } from './hotspots'
import { ACTION_ROUTES, type AtelierNavAction } from './navigation'
import { useGolemVisual, type GolemVisualContext } from './golem-visual-state'
import { useRoomState, useActivitySnapshot } from './room-state'
import { useActivityManager } from './activity-manager'
import { useWalkingController } from './walking-controller'
import { useWorkspaceSnapshot } from '../../lib/workspace-state'
import { workerInfoFromSnapshot } from './workspace-sync'
import { OFFICE_ROOM, SURFACE_ENTRY_EVENTS, EVENT_ACTIVITY_MAP, STATE_UI } from './constants'
import type { FocusTarget } from './types'

type RouteAction = Exclude<AtelierNavAction, 'FOCUS_AGENT'>

/**
 * Where the camera glides for each navigation origin — objects first
 * (hotspot ids), actions as fallback (overlay buttons / HUD links).
 * Every id is a real OFFICE_ROOM.focusTargets entry.
 */
const FOCUS_BY_ORIGIN: Record<string, string> = {
  workstation: 'main-desk',
  'monitor-array': 'monitor',
  whiteboard: 'whiteboard',
  'forge-racks': 'forge',
  'ops-bench': 'ops',
}

const FOCUS_BY_ACTION: Record<RouteAction, string> = {
  OPEN_COMMAND: 'main-desk',
  OPEN_FORGE: 'monitor',
  OPEN_MISSIONS: 'whiteboard',
  OPEN_AGENCY: 'ops',
  FOCUS_TASK: 'whiteboard',
  FOCUS_TERMINAL: 'main-desk',
}

/** How long the camera glides toward an object before its surface opens. */
const NAVIGATE_AFTER_MS = 620

/**
 * Scene — the 3D scene assembled inside a Canvas.
 *
 * Architecture:
 *   <Canvas>               — R3F WebGL context + render loop
 *     <PerformanceMonitor>  — auto-adjusts DPR to maintain 60 FPS
 *     <Lighting>            — ambient + directional + accent + lamp lights
 *     <CameraRig>           — OrbitControls + smooth focus/reset + idle sway
 *     <Furniture>           — floor, walls, desk, chair, monitor, whiteboard, coffee, window
 *     <EnvironmentLife>     — dust particles, ambient effects
 *     <CharacterController> — worker driven by ActivityManager + WalkingController
 *
 * Systems (non-visual, drive the character):
 *   - RoomState: central store, no re-renders
 *   - ActivityManager: maps WorkspaceState phases onto activities
 *   - WorkspaceState (src/lib/workspace-state.ts): shared live view of HQ
 *   - WalkingController: reusable movement system
 *
 * The camera ref is held at this level so the HTML overlay can call
 * reset() and focusOn() imperatively.
 */
interface SceneProps {
  /** Which surface opened The Room (drive | cruise | learn | chat). */
  from?: string
  /** Whether that surface had an active run when it opened The Room. */
  state?: 'working' | 'idle'
}

export function Scene({ from, state }: SceneProps) {
  const router = useRouter()
  const cameraRef = useRef<CameraHandle>(null)
  const [focusedTarget, setFocusedTarget] = useState<string | null>(null)
  const [dpr, setDpr] = useState(1.5)
  // WebGL capability — checked on mount, never during SSR/hydration. A
  // denied context must swap to the offline panel BEFORE R3F constructs a
  // renderer: its failure throws asynchronously (RAF/microtask), where no
  // error boundary can reach it.
  const [glFailed, setGlFailed] = useState(false)
  useEffect(() => {
    try {
      const probe = document.createElement('canvas')
      const gl = probe.getContext('webgl2') ?? probe.getContext('webgl')
      if (!gl) setGlFailed(true)
    } catch {
      setGlFailed(true)
    }
  }, [])
  const [golemHovered, setGolemHovered] = useState(false)
  // Selected crew member — earns them a speech bubble until cleared.
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null)

  // ── Core systems ──────────────────────────────────────────────
  const store = useRoomState()
  const walker = useWalkingController()
  const activityManager = useActivityManager(store, walker)

  // ── Worker context — real data for the speech bubble / HUD ─────
  // One source: WorkspaceState (src/lib/workspace-state.ts), the same store
  // that drives the character's activities. It composes /api/usage,
  // /api/activity/recent, /api/agency and /api/missions — the same endpoints
  // and derivations the homepage, Usage page and Agency tab already read, so
  // no surface can disagree. Surface/state come from the entry context
  // (?from=/&state=). No filler is fabricated downstream.
  const ws = useWorkspaceSnapshot()
  // Agent 1's contract: derived visual state machine + real context,
  // recomputed only when a poll actually changes data (discrete, never per frame).
  const visual: GolemVisualContext = useGolemVisual()
  const workerInfo: WorkerInfo = useMemo(
    () => workerInfoFromSnapshot(ws, { surface: from, state }),
    [ws, from, state],
  )

  // ── Worker HUD (opened by clicking the character) ──────────────
  // Screen-space overlay rather than an in-canvas drei <Html> — a
  // conditionally-mounted Html fails to portal children after the
  // initial mount, and a fixed panel is more readable regardless.
  const [hudOpen, setHudOpen] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const { label: activityLabel } = useActivitySnapshot(store)
  useEffect(() => {
    if (!hudOpen) return
    const id = setInterval(() => setElapsed(store.character.activityElapsed), 1000)
    return () => clearInterval(id)
  }, [hudOpen, store])

  // ── Camera controls ───────────────────────────────────────────
  const handleReset = useCallback(() => {
    cameraRef.current?.reset()
    cameraRef.current?.followTarget(null)
    setFocusedTarget(null)
    setSelectedAgentId(null)
  }, [])

  const handleFocus = useCallback((target: FocusTarget) => {
    cameraRef.current?.focusOn(target)
    setFocusedTarget(target.id)
  }, [])

  // Escape — command-center muscle memory. Closes the worker HUD first,
  // then clears crew selection; otherwise it is Home: glide back and clear
  // the focus state.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.metaKey || e.ctrlKey || e.altKey) return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      if (hudOpen) setHudOpen(false)
      else if (selectedAgentId) setSelectedAgentId(null)
      else handleReset()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hudOpen, selectedAgentId, handleReset])

  // ── Navigation — the ONLY place the Atelier touches the router ──
  // Objects emit conceptual actions (see navigation.ts); this dispatcher
  // resolves them: the camera glides toward the object's focus target and
  // the real HQ surface opens as the glide settles — the move-in reads as
  // one deliberate gesture. A second click during the glide navigates
  // immediately instead of restarting it. FOCUS_AGENT stays in-room.
  const [hoveredHotspot, setHoveredHotspot] = useState<HotspotHover | null>(null)
  const navTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const navigatingRef = useRef(false)

  const dispatchAction = useCallback(
    (action: AtelierNavAction, origin?: string) => {
      if (navTimerRef.current) {
        clearTimeout(navTimerRef.current)
        navTimerRef.current = null
      }

      if (action === 'FOCUS_AGENT') {
        navigatingRef.current = false
        const stationId = store.character.targetStationId ?? store.character.stationId
        const station = OFFICE_ROOM.stations.find((s) => s.id === stationId)
        const base = station ? station.position : OFFICE_ROOM.characterSpawn
        handleFocus({
          id: 'golem',
          label: 'Golem',
          position: [base[0], 1.2, base[2]],
          distance: 3.6,
        })
        setElapsed(store.character.activityElapsed)
        setHudOpen(true)
        return
      }

      if (navigatingRef.current) {
        // Glide already running for an earlier pick — this click just goes.
        navigatingRef.current = false
        router.push(ACTION_ROUTES[action].href)
        return
      }

      const focusId = (origin && FOCUS_BY_ORIGIN[origin]) || FOCUS_BY_ACTION[action]
      const target = OFFICE_ROOM.focusTargets.find((f) => f.id === focusId)
      if (target) {
        navigatingRef.current = true
        cameraRef.current?.focusOn(target)
        setFocusedTarget(target.id)
        navTimerRef.current = setTimeout(() => {
          navTimerRef.current = null
          router.push(ACTION_ROUTES[action].href)
        }, NAVIGATE_AFTER_MS)
      } else {
        router.push(ACTION_ROUTES[action].href)
      }
    },
    [router, store, handleFocus],
  )

  useEffect(
    () => () => {
      if (navTimerRef.current) clearTimeout(navTimerRef.current)
    },
    [],
  )

  const handleCharacterClick = useCallback(() => {
    if (hudOpen) {
      setHudOpen(false)
      return
    }
    dispatchAction('FOCUS_AGENT')
  }, [hudOpen, dispatchAction])

  // ── Entry context — opened via a "See Golem" button ────────────
  // When a surface opened The Room, its run state at that moment is seeded
  // through the same event pipeline (seedEntry) and the camera glides onto
  // the worker's station. The seed holds the pose only while real workspace
  // data has nothing stronger to say (derived idle) and expires on its own —
  // the live sync keeps running, so the scene converges on reality instead
  // of freezing an arrival snapshot. Direct visits (no `from`) get the pure
  // ambient view of real activity.
  useEffect(() => {
    if (!from) return
    const entry = SURFACE_ENTRY_EVENTS[from]
    if (!entry) return
    const event = state === 'working' ? entry.working : entry.idle
    activityManager.seedEntry(event)
    activityManager.dispatch(event)

    // Focus the camera on the station this event sends the worker to.
    // Small delay: lets the canvas settle and reads as a deliberate move.
    const stationId = EVENT_ACTIVITY_MAP[event]?.station
    const station = OFFICE_ROOM.stations.find((s) => s.id === stationId)
    if (!station) return
    const focusTarget =
      OFFICE_ROOM.focusTargets.find((f) => f.id === (station.id === 'desk' ? 'main-desk' : station.id)) ??
      {
        id: station.id,
        label: station.label,
        position: [station.position[0], station.position[1] + 1.2, station.position[2]] as [number, number, number],
        distance: 5,
      }
    const timer = setTimeout(() => handleFocus(focusTarget), 700)
    return () => clearTimeout(timer)
    // activityManager/handleFocus are stable per mount; re-run only on URL context change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, state])

  // ── Per-frame tick for the activity manager ───────────────────
  // We use a lightweight component inside the Canvas to drive ticks
  return (
    <div className="relative h-screen w-full">
      {glFailed ? (
        <AtelierOffline />
      ) : (
      <WebglErrorBoundary>
      <Canvas
        shadows
        dpr={dpr}
        gl={{
          antialias: true,
          alpha: false,
          powerPreference: 'high-performance',
        }}
        onCreated={({ gl }) => {
          // Global exposure lift — the ACES tonemapper crushes an already
          // dark scene; 1.25 keeps highlights filmic but opens the shadows.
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
        <fog attach="fog" args={['#0c0f11', 16, 42]} />

        {/*
          Static, dim IBL — metals need SOMETHING to reflect or they read
          as black holes. This is not a brightness layer: environmentIntensity
          stays low and the lightformers echo the actual rig (warm key
          front-right, cool fill back-left, a faint green strip low behind,
          gray zenith), so reflections agree with the direct light.
          frames={1} renders the cubemap exactly once — zero per-frame cost.
        */}
        <Environment frames={1} resolution={64} environmentIntensity={0.35}>
          <Lightformer form="rect" intensity={1.2} color="#ffd9ae" position={[4, 6, 3]} scale={[3, 3, 1]} target={[0, 0, 0]} />
          <Lightformer form="rect" intensity={0.7} color="#6f93b8" position={[-6, 4, -4]} scale={[3, 2, 1]} target={[0, 0, 0]} />
          <Lightformer form="rect" intensity={0.5} color="#2f6b46" position={[0, 0.5, -6]} scale={[6, 1, 1]} target={[0, 0, 0]} />
          <Lightformer form="circle" intensity={0.35} color="#3a444c" position={[0, 8, 0]} rotation-x={Math.PI / 2} scale={8} target={[0, 0, 0]} />
        </Environment>

        <Suspense fallback={null}>
          <Lighting room={OFFICE_ROOM} />
          <CameraRig
            ref={cameraRef}
            initialPosition={OFFICE_ROOM.cameraInitial}
            target={OFFICE_ROOM.cameraTarget}
          />
          <Furniture />
          {/* Thought display — real agent streams on the wall's center
              screen; renders nothing while no agent is live */}
          <ThoughtMonitorScreen />
          <EnvironmentLife />
          <CharacterController
            store={store}
            walker={walker}
            spawnPosition={OFFICE_ROOM.characterSpawn}
            info={workerInfo}
            onCharacterClick={handleCharacterClick}
            onHoverChange={setGolemHovered}
            highlighted={golemHovered}
          />
          {/* Floating terminal above the worker's head — same stream,
              fades while walking, gone entirely when idle */}
          <ThoughtFloat store={store} />

          {/* The rest of the floor — one figure per enabled roster agent,
              state-driven, bubbles only while active/selected/hovered */}
          <WorkerCrew selectedId={selectedAgentId} onSelect={setSelectedAgentId} />

          {/* Activity manager tick — drives the character's behavior */}
          <ActivityTicker activityManager={activityManager} />

          {/* Interactive object zones — single click glides the camera and
              opens the zone's surface; hover fades in brackets + sheen and
              anchors a small contextual label near the pointer; the zone a
              glide is heading toward flares its brackets once */}
          <ObjectHotspots onAction={dispatchAction} onHover={setHoveredHotspot} focusedId={focusedTarget} />
        </Suspense>
      </Canvas>
      </WebglErrorBoundary>
      )}

      {/* Worker HUD — model / mission / task / progress / terminals,
          all real context from Agent 1's visual-state contract */}
      {hudOpen && (
        <WorkerHud
          info={workerInfo}
          visual={visual}
          activityLabel={activityLabel || 'idle'}
          elapsed={elapsed}
          onAction={dispatchAction}
          onClose={() => setHudOpen(false)}
        />
      )}

      {/* HTML overlay — UI chrome on top of the 3D canvas */}
      <RoomOverlay
        room={OFFICE_ROOM}
        focusedTarget={focusedTarget}
        onReset={handleReset}
        onFocus={handleFocus}
        activityLabel={store.getActivity()}
        hovered={hoveredHotspot}
        onAction={dispatchAction}
        visual={visual}
      />

      {/* Loading screen — Suspense fallback for the Canvas */}
      <Suspense fallback={<LoadingScreen />}>
        <SceneReady />
      </Suspense>
    </div>
  )
}

/** Drives the activity manager tick inside the Canvas's render loop. */
function ActivityTicker({ activityManager }: { activityManager: ReturnType<typeof useActivityManager> }) {
  // useFrame is only available inside Canvas — this component exists
  // solely to call activityManager.tick() each frame
  useFrame((_, delta) => {
    activityManager.tick(delta)
  })
  return null
}

/** No-op component that just renders children — keeps Suspense happy. */
function SceneReady() {
  return null
}

// ── Worker HUD ─────────────────────────────────────────────────────
// Minimal by design: one panel, mono type, one accent dot. Everything
// shown traces to a real signal in GolemVisualContext; absent signals
// simply don't render a row.

function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const m = Math.floor(s / 60)
  return m > 0 ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`
}

function HudRow({ k, v, title }: { k: string; v: string; title?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-[3px]" title={title}>
      <span className="shrink-0 text-[9px] uppercase tracking-widest text-muted-foreground/70">{k}</span>
      <span className="truncate text-right text-[10px] text-foreground">{v}</span>
    </div>
  )
}

function WorkerHud({
  info,
  visual,
  activityLabel,
  elapsed,
  onAction,
  onClose,
}: {
  info?: WorkerInfo
  /** Derived visual state machine + real context (golem-visual-state.ts). */
  visual: GolemVisualContext
  activityLabel: string
  elapsed: number
  onAction: (action: AtelierNavAction, origin?: string) => void
  onClose: () => void
}) {
  const ui = STATE_UI[visual.state] ?? STATE_UI.idle
  const task = visual.activeTask ?? info?.taskLine
  const pct =
    visual.progress && visual.progress.total > 0
      ? Math.round((visual.progress.completed / visual.progress.total) * 100)
      : null

  return (
    <aside
      data-testid="atelier-worker-hud"
      className="absolute bottom-6 right-6 z-20 w-[248px] rounded-lg border border-border/80 bg-surface-secondary/85 p-3 font-mono shadow-[0_8px_32px_rgba(0,0,0,0.45)] backdrop-blur-sm"
    >
      {/* State header */}
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2" title={visual.reason}>
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${visual.state === 'error' ? 'animate-pulse' : ''}`}
            style={{ background: ui.dot, boxShadow: `0 0 6px ${ui.dot}` }}
          />
          <span className={`text-[10px] font-medium uppercase tracking-widest ${ui.text}`}>
            {visual.state}
          </span>
        </span>
        <span className="flex items-center gap-2">
          <span className="text-[9px] tabular-nums text-muted-foreground/60">{formatElapsed(elapsed)}</span>
          <button
            onClick={onClose}
            aria-label="Close worker context"
            className="-mr-1 px-1 text-xs leading-none text-muted-foreground/60 transition-colors hover:text-foreground"
          >
            ×
          </button>
        </span>
      </div>

      <div className="my-2 h-px bg-border/60" />

      {/* Live context rows — present only when the workspace says so */}
      <div>
        {(visual.activeAgent || visual.currentModel || task || info?.missionLine) && (
          <p className="pb-0.5 text-[8px] uppercase tracking-[0.18em] text-muted-foreground/50">
            live context
          </p>
        )}
        {visual.activeAgent && <HudRow k="agent" v={visual.activeAgent} />}
        {visual.currentModel && <HudRow k="model" v={visual.currentModel} />}
        {task && <HudRow k="task" v={task} title={task} />}
        {info?.missionLine && <HudRow k="mission" v={info.missionLine} title={info.missionLine} />}
        {!visual.activeAgent && !visual.currentModel && !task && !info?.missionLine && (
          <p className="py-1 text-[10px] leading-relaxed text-muted-foreground/70">
            no agents mid-run — ambient floor
          </p>
        )}
      </div>

      {/* Real task progress over the newest active mission */}
      {visual.progress && pct !== null && (
        <div className="mt-2 flex items-center gap-2">
          <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-border/70">
            <div
              className="h-full rounded-full transition-[width] duration-700 ease-out"
              style={{ width: `${pct}%`, background: ui.dot }}
            />
          </div>
          <span className="shrink-0 font-mono text-[9px] tabular-nums text-muted-foreground">
            {pct}% · {visual.progress.completed}/{visual.progress.total}
          </span>
        </div>
      )}

      {/* Terminal + event context — the room's connection to Command */}
      {(visual.terminalActivity.count > 0 || visual.latestEvent) && (
        <>
          <div className="my-2 h-px bg-border/40" />
          <p className="pb-0.5 text-[8px] uppercase tracking-[0.18em] text-muted-foreground/50">
            floor feed
          </p>
          {visual.terminalActivity.count > 0 && (
            <p className="truncate pb-1 text-[9px] text-muted-foreground/80" title={visual.terminalActivity.names.join(', ')}>
              {visual.terminalActivity.count} terminal{visual.terminalActivity.count === 1 ? '' : 's'}
              {visual.terminalActivity.names.length > 0 && ` · ${visual.terminalActivity.names.slice(0, 3).join(', ')}`}
            </p>
          )}
          {visual.latestEvent && (
            <p className="truncate text-[9px] text-muted-foreground/60" title={`${visual.latestEvent.agent ?? 'system'} · ${visual.latestEvent.type}`}>
              ▸ {visual.latestEvent.agent ?? 'system'} · {visual.latestEvent.type}
            </p>
          )}
        </>
      )}

      {/* Deep links into the surfaces this context lives on — same action
          layer the 3D objects use, so destinations stay identical */}
      <div className="mt-2 flex items-center justify-between border-t border-border/50 pt-2">
        <button
          onClick={() => onAction('FOCUS_TASK')}
          data-testid="atelier-hud-missions"
          className="flex items-center gap-1 text-[9px] uppercase tracking-wider text-muted-foreground transition-colors hover:text-primary"
        >
          missions <ArrowUpRight className="h-2.5 w-2.5" />
        </button>
        <span className="text-[9px] lowercase text-muted-foreground/50">{activityLabel}</span>
        <button
          onClick={() => onAction('FOCUS_TERMINAL')}
          data-testid="atelier-hud-command"
          className="flex items-center gap-1 text-[9px] uppercase tracking-wider text-muted-foreground transition-colors hover:text-primary"
        >
          command <ArrowUpRight className="h-2.5 w-2.5" />
        </button>
      </div>
    </aside>
  )
}

// ── WebGL failure handling ─────────────────────────────────────────
// A denied or lost GL context must not take the whole page down. Two
// layers:
//   1. AtelierOffline — rendered when the capability probe (above) finds
//      no WebGL; swaps in BEFORE R3F can throw.
//   2. WebglErrorBoundary — catches render-phase failures that still get
//      through (context loss mid-session, driver errors surfaced as
//      render exceptions).
// Neither path fakes a working scene; both keep the overlay's navigation
// and return links alive.

function AtelierOffline() {
  return (
    <div className="flex h-full items-center justify-center p-8" data-testid="atelier-webgl-fallback">
      <div className="max-w-sm rounded-lg border border-border/70 bg-surface-secondary/85 p-5 text-center">
        <p className="font-mono text-[10px] uppercase tracking-widest text-primary">Atelier offline</p>
        <p className="mt-2 font-mono text-[11px] leading-relaxed text-muted-foreground">
          The 3D scene could not start — this browser or machine refused a WebGL context.
          The workspace itself is unaffected.
        </p>
        <a
          href="/forge"
          className="mt-4 inline-block rounded border border-border/80 bg-surface-secondary/80 px-3 py-1.5 font-mono text-[10px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
        >
          back to workspace →
        </a>
      </div>
    </div>
  )
}

class WebglErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(err: unknown) {
    console.error('[atelier] 3D scene failed:', err)
  }

  render() {
    if (this.state.failed) return <AtelierOffline />
    return this.props.children
  }
}
