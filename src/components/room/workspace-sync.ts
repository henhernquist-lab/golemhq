// workspace-sync — the Atelier's read-side adapter over WorkspaceState.
//
// Pure functions only: snapshot/phase in, RoomEventType / WorkerInfo fields
// out. No fetching, no timers, no React. The scene and activity manager call
// these as real data arrives so every state the 3D scene can show traces back
// to a live workspace signal (see src/lib/workspace-state.ts for sources).
//
// Kept dependency-light with relative imports so the mapping can be compiled
// and asserted in isolation.

import type { RoomEventType } from './types'
import type { WorkerInfo } from './character'
import { currentModelOf, type WorkspacePhase, type WorkspaceSnapshot } from '../../lib/workspace-state'

/**
 * The single mapping from a derived workspace phase to a room event.
 * Every phase has an entry; EVENT_ACTIVITY_MAP turns it into an
 * activity + station for the character.
 */
export function phaseToRoomEvent(phase: WorkspacePhase): RoomEventType {
  switch (phase) {
    case 'error': return 'system.error'
    case 'waiting': return 'system.waiting'
    case 'planning': return 'drive.planning'
    case 'coding': return 'drive.editing'
    case 'running': return 'cruise.scanning'
    case 'thinking': return 'chat.thinking'
    case 'success': return 'memory.storing'
    case 'idle': return 'system.idle'
  }
}

/** "repo · goal" for the active mission — empty when none is in flight. */
export function missionLineOf(snap: WorkspaceSnapshot): string | undefined {
  const m = snap.activeMissions[0]
  if (!m) return undefined
  const repo = m.repo || 'mission'
  const goal = m.goal.length > 64 ? `${m.goal.slice(0, 63)}…` : m.goal
  return goal ? `${repo} · ${goal}` : `${repo} · ${m.status}`
}

/** Real task title from mission_events payloads, else undefined. */
export function taskLineOf(snap: WorkspaceSnapshot): string | undefined {
  if (snap.phase === 'idle' || snap.phase === 'error') return undefined
  for (const agent of snap.agents) {
    if ((agent.live === 'running' || agent.live === 'validating') && agent.currentTaskTitle) {
      return agent.currentTaskTitle
    }
  }
  return undefined
}

/** Assembles the character/HUD context purely from real snapshot data. */
export function workerInfoFromSnapshot(
  snap: WorkspaceSnapshot,
  entry: { surface?: string; state?: 'working' | 'idle' },
): WorkerInfo {
  // Freshness-gated (currentModelOf): usage_log rows persist forever, so an
  // ungated fallback here once had the Room saying "Chat · <retired model>"
  // off a days-old row. No fresh signal → no model line at all.
  const topModel = currentModelOf(snap) ?? undefined
  const requests = snap.usageToday?.requests ?? null
  const modelLine =
    topModel !== undefined
      ? requests !== null
        ? `${topModel} · ${requests} req today`
        : topModel // request count unseen this poll — show the name only
      : undefined

  let recentActivityLine: string | undefined
  if (snap.activity?.isActive && snap.activity.at) {
    const at = snap.activity.at
    const mins = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60000))
    const ago = mins < 1 ? 'just now' : mins < 60 ? `${mins}m ago` : `${Math.floor(mins / 60)}h ago`
    const modeLabel = snap.activity?.mode ? snap.activity.mode[0].toUpperCase() + snap.activity.mode.slice(1) : 'Activity'
    recentActivityLine = `${modeLabel} · ${snap.activity?.modelLabel ?? 'unknown model'} · ${ago}`
  }

  const errReason = snap.activity?.errorReason?.trim()
  const errorReason = errReason ? errReason : undefined

  const mission = missionLineOf(snap)
  const task = taskLineOf(snap)

  // Which named agent is actually mid-run right now, for the HUD. Undefined
  // unless a real agent is running — the roster is never invented.
  const busyAgent = snap.agents.find((a) => a.live === 'running' || a.live === 'validating')

  return {
    ...entry,
    topModel,
    modelLine,
    recentActivityLine,
    errorReason,
    missionLine: mission,
    taskLine: task !== undefined && busyAgent ? `${busyAgent.name}: ${task}` : task,
  }
}
