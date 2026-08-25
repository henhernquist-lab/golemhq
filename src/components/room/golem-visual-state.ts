// golem-visual-state — The Atelier's clean visual-state contract.
//
// Golem's body is driven by a small deterministic state machine whose
// ONLY input is real workspace information (WorkspaceSnapshot, see
// src/lib/workspace-state.ts). Nothing here generates behavior that the
// workspace does not justify: every state, and every context field,
// traces to a live signal another surface already reads.
//
// Layering (workspace state vs animation state):
//   WorkspaceSnapshot ──derive──▶ GolemVisualState + context   (this file)
//   GolemVisualState ──map──────▶ room Activity + station      (existing maps)
//   Activity ──────────────────▶ pose/animation in useFrame    (character.tsx)
//
// React discipline: state changes are DISCRETE (poll-driven, ≥6s apart,
// version-gated). Consumers re-render only when the derived state or
// context actually changes; per-frame animation never touches this
// module — it reads refs inside useFrame.

import { useSyncExternalStore } from 'react'
import type { WorkspacePhase, WorkspaceSnapshot } from '../../lib/workspace-state'
import {
  currentModelOf,
  getWorkspaceSnapshot,
  subscribeWorkspaceState,
  EMPTY_SNAPSHOT,
} from '../../lib/workspace-state'
import type { Activity } from './types'
import { EVENT_ACTIVITY_MAP } from './constants'
import { phaseToRoomEvent } from './workspace-sync'

/**
 * The visual state of Golem, deterministic from workspace reality.
 * Names are the architecture's existing WorkspacePhase vocabulary —
 * they already match the requested machine exactly:
 *
 *   'idle' | 'thinking' | 'planning' | 'coding' | 'running'
 *   | 'waiting' | 'success' | 'error'
 */
export type GolemVisualState = WorkspacePhase

/** Real task progress over the newest active mission, when derivable. */
export interface GolemTaskProgress {
  completed: number
  total: number
}

/** Everything the scene (and Agent 2) can know about why Golem looks how he looks. */
export interface GolemVisualContext {
  /** Current visual state — see GOLEM_STATE_TRIGGERS for exact conditions. */
  state: GolemVisualState
  /**
   * Which real signal produced this state. Derived from the same snapshot,
   * so it can always be quoted next to the pose without inventing detail.
   */
  reason: string
  /** Named agent currently mid-run (live === running|validating), else null. */
  activeAgent: string | null
  /** That agent's current task title from real event payloads, else null. */
  activeTask: string | null
  /** Model behind the most recent activity, else today's top model, else null. */
  currentModel: string | null
  /**
   * completed/total tasks of the newest active mission, counted from real
   * mission_events only. Null when no active mission or no creation events
   * in the window — never fabricated.
   */
  progress: GolemTaskProgress | null
  /** Open terminal panes (read-only view owned by drive-terminal-workspace). */
  terminalActivity: { count: number; names: string[] }
  /** Newest real mission_event across all missions, else null. */
  latestEvent: { type: string; ts: string; agent: string | null } | null
}

/**
 * Exactly what puts the machine in each state. Mirrors the documented
 * precedence in deriveWorkspacePhase (src/lib/workspace-state.ts) — that
 * function is the single source of truth; this table documents it for
 * consumers. Higher rows win.
 */
export const GOLEM_STATE_TRIGGERS: Readonly<Record<GolemVisualState, string>> = {
  error:
    'A real failure is fresh: /api/activity/recent carries an error reason, an agent derived "failed" within 10 min, or a mission flipped to failed within 2 min.',
  waiting:
    'A mission is awaiting_approval (approval gate standing).',
  planning:
    'A Layer-1 orchestrator is mid-run (planner/scheduler/coordinator events), or a mission is in status planning.',
  coding:
    'A builder/validator agent is mid-run, or recent drive model usage is active.',
  running:
    'A mission is in flight (status running) without a finer per-agent signal, or Cruise usage is active.',
  thinking:
    'Recent non-drive model usage is active (chat / lab / learn / scribe).',
  success:
    'A mission reached completed within the last 90s (COMPLETION_WINDOW_MS) and nothing stronger outranks it.',
  idle:
    'No stronger signal exists — no fresh failures, approvals, runs, or recent usage. While a See-Golem entry seed (?from=&state=working) is alive, idle defers to that seed for up to 90s; polling reasserts reality after.',
}

/**
 * Pure derivation: snapshot → visual state machine + exposed context.
 * No clocks, no randomness, no fetching. Same input → same output.
 */
export function deriveGolemVisual(snap: WorkspaceSnapshot): GolemVisualContext {
  const busy = snap.agents.find((a) => a.live === 'running' || a.live === 'validating') ?? null

  return {
    state: snap.phase,
    reason: reasonFor(snap),
    activeAgent: busy ? busy.name : null,
    activeTask: busy?.currentTaskTitle ?? null,
    // Freshness-gated (see currentModelOf): a stale usage_log row must not
    // put a retired model's name in the HUD as if it were running now.
    currentModel: currentModelOf(snap),
    progress: snap.taskProgress,
    terminalActivity: snap.terminals,
    latestEvent: snap.latestEvent,
  }
}

/** Best-effort trace of WHICH real signal holds the state — snapshot-local. */
function reasonFor(snap: WorkspaceSnapshot): string {
  const err = snap.activity?.errorReason?.trim()
  if (snap.phase === 'error') {
    if (err) return snap.activity?.errorSource ? `${snap.activity.errorSource}: ${err}` : err
    const failed = snap.agents.find((a) => a.live === 'failed')
    if (failed) return failed.detail ? `${failed.name}: ${failed.detail}` : `${failed.name}: run failed`
    return 'recent failure'
  }
  const approval = snap.activeMissions.find((m) => m.status === 'awaiting_approval')
  if (approval) return `mission awaiting approval · ${approval.repo}`
  const orchestrator = snap.agents.find((a) => a.layer === 1 && (a.live === 'running' || a.live === 'validating'))
  if (orchestrator) return `${orchestrator.name} ${orchestrator.detail ?? 'mid-run'}`
  const builder = snap.agents.find((a) => a.live === 'running' || a.live === 'validating')
  if (builder) return `${builder.name} ${builder.detail ?? 'executing a task'}`
  const planningMission = snap.activeMissions.find((m) => m.status === 'planning')
  if (planningMission) return `mission planning · ${planningMission.repo}`
  const runningMission = snap.activeMissions.find((m) => m.status === 'running')
  if (runningMission) return `mission running · ${runningMission.repo}`
  const mode = snap.activity?.mode
  if (snap.activity?.isActive && mode) {
    if (mode === 'drive') return 'drive session active'
    if (mode === 'cruise') return 'cruise scan active'
    return `${mode} session active`
  }
  if (snap.recentlyCompleted) {
    return `completed · ${snap.recentlyCompleted.repo}`
  }
  if (!snap.ready) return 'awaiting first poll'
  return 'no active signals'
}

/**
 * Visual mapping — REUSES the existing single-source maps rather than
 * adding a second table: state → RoomEvent (phaseToRoomEvent) →
 * activity/station (EVENT_ACTIVITY_MAP). This is exactly the pipeline
 * useActivityManager drives, so the exposed contract and the rendered
 * character cannot drift.
 */
export function visualActivityOf(state: GolemVisualState): Activity {
  return EVENT_ACTIVITY_MAP[phaseToRoomEvent(state)].activity
}

export function visualStationOf(state: GolemVisualState): string | null {
  return EVENT_ACTIVITY_MAP[phaseToRoomEvent(state)].station ?? null
}

// ── React binding — discrete updates only ───────────────────────────

const EMPTY_CONTEXT: GolemVisualContext = deriveGolemVisual(EMPTY_SNAPSHOT)

let cachedVersion = -1
let cachedContext: GolemVisualContext = EMPTY_CONTEXT

function cachedContextGetter(): GolemVisualContext {
  const snap = getWorkspaceSnapshot()
  if (snap.version !== cachedVersion) {
    cachedVersion = snap.version
    cachedContext = deriveGolemVisual(snap)
  }
  return cachedContext
}

/**
 * Subscribe to Golem's visual state + context. Re-renders ONLY when a
 * poll changes the underlying snapshot (version bump) — never per frame.
 * Server snapshot is the inert empty context.
 */
export function useGolemVisual(): GolemVisualContext {
  return useSyncExternalStore(subscribeWorkspaceState, cachedContextGetter, () => EMPTY_CONTEXT)
}
