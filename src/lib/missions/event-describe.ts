// Event → human line for the Command feed.
//
// Pure and side-effect free so it can be imported both by the feed component
// (head-agent) and by verification scripts. One description per event type, in
// the words Henry would use. Returning `null` means the event has no line.
//
// The silent-failure discipline this file enforces: an event that recorded a
// reason (failure, refusal, empty, degraded) must RENDER that reason, not a
// success-shaped default. See the `planner.context` case below — the exact
// B-20 case this module exists for.

import type { MissionEvent } from './types'

type Payload = Record<string, unknown>

function p(event: MissionEvent): Payload {
  return (event.payload ?? {}) as Record<string, unknown>
}

export function describeMissionEvent(event: MissionEvent): string | null {
  const payload = p(event)
  const agent = typeof payload.agent === 'string' ? payload.agent : null
  switch (event.type) {
    case 'mission.created': return 'mission created'
    case 'planner.context':
      // A plan built with zero repo grounding looks exactly like a grounded
      // one in the task graph, so the feed must never render it as a success.
      // The planner records the reason in the warning — surface it verbatim
      // whenever it is present; only a manifest-backed read is a plain "read".
      return typeof payload.warning === 'string' && payload.warning.length > 0
        ? `planned WITHOUT repo context — ${payload.warning}`
        : `read repo context (${payload.manifestFile ?? 'no manifest'})`
    case 'planner.usage': return `planner spent ${payload.totalTokens ?? '?'} tokens · $${Number(payload.costUsd ?? 0).toFixed(4)}`
    case 'task.created': return `task queued: ${payload.title ?? ''}`
    case 'planner.completed': return `plan ready — ${payload.taskCount ?? '?'} tasks`
    // ── Batch 11: the plan approval gate ────────────────────────────────
    // Ported in when this module was merged with the Batch 11 and multi-host
    // work. Both landed their own cases on the old inline switch, and adopting
    // the extraction without these would have re-created the exact dead-feed
    // bug this file exists to fix — in the two newest subsystems, where the
    // feed going quiet is least recoverable.
    case 'plan.gate_degraded': return `plan gate holding at "${payload.holding}" — ${payload.migration} not applied`
    case 'task.agent_assigned': return 'builder pinned at the gate'
    case 'plan.approved':
      return `plan approved — ${payload.taskCount ?? '?'} tasks${Number(payload.reassigned) > 0 ? `, ${payload.reassigned} reassigned` : ''}`
    case 'scheduler.assignment_unavailable':
      return `approved builder unavailable: ${String(payload.error ?? '').slice(0, 90)}`
    // ── Multi-host dispatch ─────────────────────────────────────────────
    case 'mission.dispatch_blocked':
      return `DISPATCH BLOCKED on "${payload.host}" — ${String(payload.reason ?? '').slice(0, 110)}`
    case 'scheduler.dispatch_failed':
      return `DISPATCH FAILED: ${String(payload.error ?? '').slice(0, 110)}`
    case 'mission.status_changed': return `mission ${payload.from} → ${payload.to}`
    case 'coordinator.leases_acquired': {
      const leases = Array.isArray(payload.leases) ? payload.leases : []
      const first = leases[0] as { pathGlob?: string; leaseType?: string } | undefined
      return `locked ${first?.pathGlob ?? 'files'} (${first?.leaseType ?? 'lease'})`
    }
    case 'coordinator.task_queued': return `queued — file conflict (${payload.detail ?? 'path clash'})`
    case 'scheduler.wave_dispatched': return 'wave dispatched'
    case 'task.status_changed':
      return agent ? `${agent}: ${payload.from} → ${payload.to}` : `task ${payload.from} → ${payload.to}`
    case 'task.worktree': return `${agent ?? 'builder'} touched ${payload.fileCount ?? 0} file(s)`
    case 'task.result_recorded': return payload.error ? `result: ${String(payload.error).slice(0, 90)}` : 'result recorded'
    case 'scheduler.task_failed': return `${agent ?? 'builder'} failed: ${String(payload.error ?? '').slice(0, 90)}`
    case 'task.validated': return `validators ${payload.passed ? 'passed' : 'failed'}`
    case 'scheduler.run':
      // The dispatch route records this same event type when scheduleTasks
      // throws off-request; without this branch the error payload renders as
      // "run: 0 dispatched, 0 failed" — a failure that reads as an empty
      // success.
      if (typeof payload.dispatchError === 'string') return `dispatch failed: ${payload.dispatchError.slice(0, 90)}`
      return `run: ${payload.dispatched ?? 0} dispatched, ${payload.failed ?? 0} failed`
    // Events recorded by the pipeline but previously invisible in the feed
    // (describe returned null and the row was filtered out). Each of these is
    // either a reason the mission stopped or a reaper acting — silence reads
    // as "nothing is happening" in exactly the situations where it isn't.
    case 'budget_exceeded': return `budget halt: ${String(payload.reason ?? 'cap breached').slice(0, 90)}`
    case 'planner.rejected': return `planning rejected — ${String(payload.reason ?? '').slice(0, 90)}`
    case 'scheduler.wave_starved': return `starved — ${payload.ready ?? '?'} ready task(s) queued behind held leases`
    case 'scheduler.worktrees_reaped': return `reaped ${Array.isArray(payload.taskIds) ? payload.taskIds.length : 0} orphaned worktree(s)`
    case 'coordinator.leases_reaped': return `reaped ${payload.count ?? 0} expired lease(s)`
    case 'coordinator.wave': return `wave: ${payload.admitted ?? 0}/${payload.ready ?? 0} admitted${payload.starved ? ' · starved' : ''}`
    case 'approval.branch_purged': return `purged rejected branch ${String(payload.branch ?? '').replace('golem/task/', '')}`
    case 'task.mcp': return `mcp: ${Array.isArray(payload.granted) ? payload.granted.length : 0} granted / ${Array.isArray(payload.requested) ? payload.requested.length : 0} requested`
    case 'task.instructions': return `${agent ?? 'builder'} briefed with ${payload.chars ?? 0} chars of standing instructions`
    // The landing (Batch 10). Without these the feed went quiet exactly where
    // the mission stops being the pipeline's business and becomes Henry's.
    case 'scheduler.work_preserved': {
      const files = Array.isArray(payload.files) ? payload.files.length : 0
      return `work saved to ${String(payload.branch ?? 'branch').replace('golem/task/', 'branch ')} (${files} file${files === 1 ? '' : 's'})`
    }
    case 'scheduler.work_lost': return `WORK LOST: ${String(payload.error ?? '').slice(0, 90)}`
    case 'scheduler.worktree_failed': return `no isolated checkout: ${String(payload.error ?? '').slice(0, 90)}`
    case 'approval.approved': return 'approved — merging'
    case 'approval.merged': return `merged ${String(payload.branch ?? '').replace('golem/task/', '')} → ${payload.targetBranch ?? 'main'}`
    case 'approval.wave_landed': return `landed on ${payload.targetBranch ?? 'main'} · ${String(payload.to ?? '').slice(0, 7)}`
    case 'approval.conflicted': return `conflict: ${String(payload.detail ?? '').slice(0, 90)}`
    case 'approval.merge_aborted': return `nothing merged — ${payload.targetBranch ?? 'main'} left untouched`
    case 'approval.rejected': return `rejected${payload.kept ? ' (branch kept)' : ''}`
    default: return null
  }
}

/**
 * The reason a mission's plan was built without repo grounding, or null when
 * the plan was grounded (or no context event exists yet).
 *
 * Derived from the stored `planner.context` event — the same row the planner
 * records and the feed renders — so the banner and the feed can never disagree.
 * The planner writes at most one per mission, so first match wins.
 */
export function planningGroundingWarning(events: MissionEvent[]): string | null {
  for (const event of events) {
    if (event.type !== 'planner.context') continue
    const warning = p(event).warning
    if (typeof warning === 'string' && warning.length > 0) return warning
    return null // a grounded plan has a warning-free planner.context row
  }
  return null
}
