// atelier-display — the presentation adapter for The Atelier's live UI.
//
// Agent 2's contract: a compact, flat view of real workspace state that
// neither fetches nor understands the workspace architecture. Everything
// here is a rename/regroup of WorkspaceSnapshot fields (see
// src/lib/workspace-state.ts) — no second fetching layer, no invented
// values. Fields the snapshot cannot derive are null with a comment
// saying why, never guessed.
//
// React discipline mirrors golem-visual-state.ts: useSyncExternalStore,
// version-gated, so consumers re-render only when a poll actually
// changes data — never per frame.

import { useSyncExternalStore } from 'react'
import type { WorkspaceSnapshot } from '../../lib/workspace-state'
import { currentModelOf, getWorkspaceSnapshot, subscribeWorkspaceState, EMPTY_SNAPSHOT } from '../../lib/workspace-state'
import type { GolemVisualState } from './golem-visual-state'

/** One mid-run agent, flattened for display. */
export interface AtelierAgentDisplay {
  id: string
  name: string
  /** Best-known model label (live activity first, then today's top model). */
  model: string | null
  /** Real live state vocabulary ('running' | 'validating'). */
  status: string
  /** Layer of the roster agent (1 orchestrator / 2 builder / 3 validator). */
  layer: 1 | 2 | 3
}

/** The active task as displayable facts only. */
export interface AtelierTaskDisplay {
  title: string
  /** Newest task.status_changed `to` in the focus mission; null if unseen. */
  status: string | null
  /**
   * completed/total as a 0..1 ratio, only when both are known.
   * Null otherwise — never estimated from elapsed time or vibes.
   */
  progress: number | null
}

export interface AtelierDisplayState {
  /** True once at least one source has answered successfully. */
  ready: boolean
  /**
   * True when every source failed on the latest poll while data is still
   * shown. The retained values are the last real ones — flagged, not
   * silently passed off as fresh.
   */
  degraded: boolean
  /** Workspace tab persisted by /forge ('command'|'forge'|'missions'|'agency'). */
  workspace: string | null
  /** Golem's derived visual state — same value the character renders. */
  phase: GolemVisualState
  agent: AtelierAgentDisplay | null
  task: AtelierTaskDisplay | null
  missions: {
    /** Missions currently in flight (planning/running/awaiting_approval). */
    active: number
    /** Missions in the API's tracked set; null before the first answer. */
    total: number | null
  }
  terminals: {
    /** Open Drive terminal panes in this browser. */
    total: number
    /**
     * Always null today: per-terminal liveness lives only inside
     * drive-terminal-workspace's memory and is not persisted anywhere this
     * layer can read, and there is no session-list endpoint. Surfaced as
     * null rather than fabricated to equal `total`.
     */
    active: number | null
    names: string[]
  }
  /** "type · agent" of the newest real mission_event; null before data. */
  latestActivity: string | null
  /** Real failure reason when the phase is error; null otherwise. */
  error: string | null
  /** Mission that completed within the completion window, else null. */
  completionEvent: { repo: string; goal: string; updatedAt: string } | null
}

function busyAgentOf(snap: WorkspaceSnapshot) {
  return snap.agents.find((a) => a.live === 'running' || a.live === 'validating') ?? null
}

/**
 * Pure derivation: snapshot → flat display state. Same input → same output;
 * no clocks, no randomness, no fetching.
 */
export function deriveAtelierDisplay(snap: WorkspaceSnapshot): AtelierDisplayState {
  const busy = busyAgentOf(snap)
  const sources = snap.sources
  // Degradation means every source HAS answered and none is healthy, yet
  // real data is still being shown (the store retains last-known values).
  // A source that has never answered stays 'pending' and does not count.
  const allFailed = Object.values(sources).every((s) => s === 'fail')
  const hasRetainedData =
    snap.agents.length > 0 ||
    snap.activeMissions.length > 0 ||
    snap.missionCount !== null ||
    snap.activity !== null

  // Freshness-gated via the store's single helper — same rule the Golem HUD
  // applies, so the two displays cannot disagree about the model in use.
  const model = currentModelOf(snap)

  const errParts = [snap.activity?.errorSource, snap.activity?.errorReason].filter(
    (p): p is string => typeof p === 'string' && p.trim().length > 0,
  )
  let error = errParts.length > 0 ? errParts.join(': ') : null
  if (error === null && snap.phase === 'error') {
    const failed = snap.agents.find((a) => a.live === 'failed')
    if (failed) error = failed.detail ? `${failed.name}: ${failed.detail}` : `${failed.name}: run failed`
  }

  return {
    ready: snap.ready,
    degraded: allFailed && hasRetainedData,
    workspace: snap.workspaceTab,
    phase: snap.phase,
    agent: busy
      ? {
          id: busy.id,
          name: busy.name,
          model,
          status: busy.live,
          layer: busy.layer,
        }
      : null,
    task:
      busy?.currentTaskTitle
        ? {
            title: busy.currentTaskTitle,
            status: snap.activeTaskStatus,
            progress:
              snap.taskProgress && snap.taskProgress.total > 0
                ? snap.taskProgress.completed / snap.taskProgress.total
                : null,
          }
        : null,
    missions: {
      active: snap.activeMissions.length,
      total: snap.missionCount,
    },
    terminals: {
      total: snap.terminals.count,
      active: null,
      names: snap.terminals.names,
    },
    latestActivity: snap.latestEvent
      ? [snap.latestEvent.type, snap.latestEvent.agent ?? 'system'].join(' · ')
      : null,
    error,
    completionEvent: snap.recentlyCompleted
      ? {
          repo: snap.recentlyCompleted.repo,
          goal: snap.recentlyCompleted.goal,
          updatedAt: snap.recentlyCompleted.updatedAt,
        }
      : null,
  }
}

// ── React binding — discrete updates only ───────────────────────────

const EMPTY_DISPLAY = deriveAtelierDisplay(EMPTY_SNAPSHOT)

let cachedVersion = -1
let cachedDisplay = EMPTY_DISPLAY

function cachedDisplayGetter(): AtelierDisplayState {
  const snap = getWorkspaceSnapshot()
  if (snap.version !== cachedVersion) {
    cachedVersion = snap.version
    cachedDisplay = deriveAtelierDisplay(snap)
  }
  return cachedDisplay
}

/**
 * Subscribe to the Atelier display state. Re-renders ONLY when a poll
 * changes the underlying snapshot (version bump) — never per frame.
 * Server snapshot is the inert empty state.
 */
export function useAtelierDisplay(): AtelierDisplayState {
  return useSyncExternalStore(subscribeWorkspaceState, cachedDisplayGetter, () => EMPTY_DISPLAY)
}
