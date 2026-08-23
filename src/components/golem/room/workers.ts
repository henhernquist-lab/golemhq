// ───────────────────────────────────────────────────────────────────
// workers — maps Golem's REAL entities onto Room workers.
//
// This is the only new data-source module. Everything downstream
// (RoomState, CharacterController, ActivityManager, speech bubbles,
// click HUD) consumes WorkerState and never reaches for a second feed.
//
// The single source of truth is Golem's real roster + mission_events,
// exactly the derivation /api/agency already uses to show live per-agent
// state (so The Room and the Agency tab cannot disagree — same lens,
// two views). There is no fabricated activity: a worker with no real
// events shows idle, and a worker whose last real failure is older than
// ERROR_TTL_MS stops reading as error.
//
// One worker per real agent/role in the roster — Coordinator, Scheduler,
// Mission Planner, and every CLI builder/validator. That maps cleanly
// onto RoomState's multi-worker design (each worker = its own store +
// walker), which is exactly what Room Phase 4 validated against.
// ───────────────────────────────────────────────────────────────────

import type { AgentLiveState } from '@/lib/missions/agent-live-state'

/** A real failure older than this no longer paints the visor amber/red. */
export const ERROR_TTL_MS = 30 * 60 * 1000

export type WorkerActivity = 'idle' | 'working' | 'validating' | 'error'

export interface WorkerState {
  /** Stable id — the agent's roster id, or the orchestrator's name. */
  id: string
  /** Display name (agent name, or the seeded orchestrator name). */
  name: string
  /** Layer 1 = orchestrator, 2 = builder, 3 = validator. */
  layer: 1 | 2 | 3
  /** Whether the worker is enabled on the roster (drives dimming). */
  enabled: boolean
  /** Real activity derived from mission_events. */
  activity: WorkerActivity
  /** Short real detail line (e.g. the failure reason, or "validators running"). */
  detail: string | null
  /** ISO timestamp of the most recent real event involving this worker. */
  lastEventAt: string | null
  /** Real mission/task context, newest first — for the click HUD feed. */
  events: { ts: string; type: string; payload: Record<string, unknown> }[]
}

/** The real activity the worker is in right now — error auto-expires. */
export function workerActivity(
  live: AgentLiveState,
  lastEventAt: string | null,
): WorkerActivity {
  if (live === 'failed') {
    if (lastEventAt && Date.now() - new Date(lastEventAt).getTime() > ERROR_TTL_MS) {
      return 'idle'
    }
    return 'error'
  }
  if (live === 'running' || live === 'validating') return live === 'validating' ? 'validating' : 'working'
  return 'idle'
}
