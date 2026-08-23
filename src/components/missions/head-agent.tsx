'use client'

// The mission ignition surface — Batch 9.
//
// Batches 1-7 built the whole pipeline (Planner → Scheduler → Coordinator →
// Builders → Validators → Approval) and proved each stage, but nothing in the
// app ever called it: `planMission` and `scheduleTasks` had no callers outside
// scripts/verify-*.mjs. Henry could watch the roster and could not start
// anything. This is the front door, and only the front door — every stage
// below it is the shipped pipeline, untouched.
//
// Two steps on purpose, not one. Planning is a bounded model call that returns
// a task graph worth reading before real CLIs start editing a real checkout,
// so the graph is shown and dispatch is a separate, deliberate press.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Loader2, Rocket, Send, AlertCircle, Play, XCircle } from 'lucide-react'

import { ApprovalGate } from '@/components/missions/approval-gate'
import { PlanGate } from '@/components/missions/plan-gate'
import { DispatchGate, useDispatchCapability } from '@/components/missions/dispatch-gate'
import { WorkspaceShell, WORKSPACE_CARD_CLASS, WORKSPACE_INSET_CLASS } from '@/components/workspace/workspace-shell'
import { StatusBadge, type BadgeTone } from '@/components/workspace/status-badge'
import { listModels, DEFAULT_MODEL_ID } from '@/lib/nim'
import type { Mission, Task, MissionEvent, TaskStatus, MissionStatus } from '@/lib/missions/types'
import { TERMINAL_MISSION_STATUSES } from '@/lib/missions/types'

/** The repo /api/missions/start defaults to — the one this surface commands. */
const DEFAULT_REPO = 'golemhq/enry.agent'

const POLL_MS = 2500

/**
 * Event types that prove the Scheduler was actually reached — including the
 * ones that prove it was reached and refused.
 *
 * A mission left `running` with every task `pending` and none of these is a
 * mission that has never actually run. That state was unreadable: the feed
 * ended at "planning → running" and the dispatch button looked live, so a
 * mission blocked an hour ago was pixel-identical to one planned five seconds
 * ago.
 *
 * `mission.dispatch_blocked` is deliberately NOT in this set. It records that
 * dispatch was *refused*, which is proof the Scheduler was never reached — so
 * counting it here would clear the banner on the strength of the very event
 * that says the work never started. Worse, it would clear it on the capable
 * host too: open the handoff link on the Codespace and the mission would look
 * idle again, which is the silent-nothing rebuilt one layer up.
 */
const DISPATCH_ATTEMPTED = new Set([
  'scheduler.wave_dispatched',
  'scheduler.run',
  'scheduler.dispatch_failed',
  'scheduler.wave_starved',
  'scheduler.worktree_failed',
])

// listModels(), not MODEL_LIST — it drops provider-retired entries, so the
// picker cannot offer a model whose only outcome is a 410. The route
// validates against the same list, so the two cannot disagree.
const PLANNER_MODELS = listModels()

const TASK_TONE: Record<TaskStatus, BadgeTone> = {
  pending: 'neutral',
  assigned: 'foreground',
  running: 'primary',
  validating: 'warning',
  complete: 'primaryStrong',
  failed: 'danger',
  blocked: 'surface',
}

const MISSION_TONE: Record<MissionStatus, BadgeTone> = {
  planning: 'neutral',
  awaiting_plan_approval: 'warning',
  awaiting_approval: 'warning',
  running: 'primary',
  completed: 'primaryStrong',
  failed: 'danger',
  cancelled: 'neutral',
}

/** Events worth a line in the feed, in the words Henry would use. */
function describe(event: MissionEvent): string | null {
  const p = (event.payload ?? {}) as Record<string, unknown>
  const agent = typeof p.agent === 'string' ? p.agent : null
  switch (event.type) {
    case 'mission.created': return 'mission created'
    case 'planner.context': return `read repo context (${p.manifestFile ?? 'no manifest'})`
    case 'planner.usage': return `planner spent ${p.totalTokens ?? '?'} tokens · $${Number(p.costUsd ?? 0).toFixed(4)}`
    case 'task.created': return `task queued: ${p.title ?? ''}`
    case 'planner.completed': return `plan ready — ${p.taskCount ?? '?'} tasks`
    // Batch 11's gate. Without these the feed goes silent across the one
    // decision that authorises every CLI run below it.
    case 'plan.gate_degraded': return `plan gate holding at "${p.holding}" — ${p.migration} not applied`
    case 'task.agent_assigned': return `builder pinned at the gate`
    case 'plan.approved':
      return `plan approved — ${p.taskCount ?? '?'} tasks${Number(p.reassigned) > 0 ? `, ${p.reassigned} reassigned` : ''}`
    case 'scheduler.assignment_unavailable': return `approved builder unavailable: ${String(p.error ?? '').slice(0, 90)}`
    case 'mission.status_changed': return `mission ${p.from} → ${p.to}`
    case 'coordinator.leases_acquired': {
      const leases = Array.isArray(p.leases) ? p.leases : []
      const first = leases[0] as { pathGlob?: string; leaseType?: string } | undefined
      return `locked ${first?.pathGlob ?? 'files'} (${first?.leaseType ?? 'lease'})`
    }
    case 'coordinator.task_queued': return `queued — file conflict (${p.detail ?? 'path clash'})`
    case 'scheduler.wave_dispatched': return 'wave dispatched'
    case 'task.status_changed':
      return agent ? `${agent}: ${p.from} → ${p.to}` : `task ${p.from} → ${p.to}`
    case 'task.worktree': return `${agent ?? 'builder'} touched ${p.fileCount ?? 0} file(s)`
    case 'task.result_recorded': return p.error ? `result: ${String(p.error).slice(0, 90)}` : 'result recorded'
    case 'scheduler.task_failed': return `${agent ?? 'builder'} failed: ${String(p.error ?? '').slice(0, 90)}`
    case 'task.validated': return `validators ${p.passed ? 'passed' : 'failed'}`
    case 'scheduler.run':
      // Two independent fixes landed on this switch and both were right about
      // different things. The dispatch route now records an off-request throw
      // as `scheduler.dispatch_failed` (below), but mission_events rows written
      // before that change still carry the error as `dispatchError` on a
      // `scheduler.run`. Dropping this branch would make those historical rows
      // render as "run: 0 dispatched, 0 failed" again — a failure that reads as
      // an empty success, which is the exact bug both fixes were closing.
      if (typeof p.dispatchError === 'string') return `dispatch failed: ${p.dispatchError.slice(0, 90)}`
      return `run: ${p.dispatched ?? 0} dispatched, ${p.failed ?? 0} failed`
    // Every case below was recorded by the pipeline and rendered as nothing:
    // `describe` returns null for an unknown type and the feed filters those
    // rows out entirely, so a starved wave, a budget halt or a Scheduler that
    // threw before doing anything left a feed that simply stopped. Silence read
    // as "still working" in precisely the situations where nothing was.
    case 'mission.dispatch_blocked':
      return `DISPATCH BLOCKED on "${p.host}" — ${String(p.reason ?? '').slice(0, 110)}`
    case 'scheduler.dispatch_failed':
      return `DISPATCH FAILED: ${String(p.error ?? '').slice(0, 110)}`
    case 'budget_exceeded': return `budget halt: ${String(p.reason ?? 'cap breached').slice(0, 90)}`
    case 'planner.rejected':
      return `PLAN REJECTED: ${String(p.reason ?? p.error ?? '').slice(0, 110)}`
    case 'scheduler.wave_starved':
      return `wave starved — ${p.ready ?? 0} ready, ${p.heldByConflict ?? 0} held by another task's lease`
    case 'coordinator.wave':
      return `coordinator: ${p.admitted ?? 0} of ${p.ready ?? 0} ready admitted${
        p.heldByConflict ? `, ${p.heldByConflict} held by file conflict` : ''
      }`
    case 'coordinator.leases_reaped': {
      const n = Array.isArray(p.leases) ? p.leases.length : (p.count ?? 0)
      return `reaped ${n} dead lease${n === 1 ? '' : 's'}`
    }
    case 'scheduler.worktrees_reaped': {
      const ids = Array.isArray(p.taskIds) ? p.taskIds.length : 0
      return `reaped ${ids} orphaned worktree${ids === 1 ? '' : 's'}`
    }
    case 'approval.branch_purged':
      return `branch purged: ${String(p.branch ?? '').replace('golem/task/', '')}`
    case 'task.mcp': return `mcp: ${Array.isArray(p.granted) ? p.granted.length : 0} granted / ${Array.isArray(p.requested) ? p.requested.length : 0} requested`
    case 'task.instructions': return `${agent ?? 'builder'} briefed with ${p.chars ?? 0} chars of standing instructions`
    // The landing (Batch 10). Without these the feed went quiet exactly where
    // the mission stops being the pipeline's business and becomes Henry's.
    case 'scheduler.work_preserved': {
      const files = Array.isArray(p.files) ? p.files.length : 0
      return `work saved to ${String(p.branch ?? 'branch').replace('golem/task/', 'branch ')} (${files} file${files === 1 ? '' : 's'})`
    }
    case 'scheduler.work_lost': return `WORK LOST: ${String(p.error ?? '').slice(0, 90)}`
    case 'scheduler.worktree_failed': return `no isolated checkout: ${String(p.error ?? '').slice(0, 90)}`
    case 'approval.approved': return 'approved — merging'
    case 'approval.merged': return `merged ${String(p.branch ?? '').replace('golem/task/', '')} → ${p.targetBranch ?? 'main'}`
    case 'approval.wave_landed': return `landed on ${p.targetBranch ?? 'main'} · ${String(p.to ?? '').slice(0, 7)}`
    case 'approval.conflicted': return `conflict: ${String(p.detail ?? '').slice(0, 90)}`
    case 'approval.merge_aborted': return `nothing merged — ${p.targetBranch ?? 'main'} left untouched`
    case 'approval.rejected': return `rejected${p.kept ? ' (branch kept)' : ''}`
    default: return null
  }
}

export function HeadAgent({ embedded = false }: { embedded?: boolean }) {
  const [goal, setGoal] = useState('')
  const [modelId, setModelId] = useState<string>(DEFAULT_MODEL_ID)
  const [starting, setStarting] = useState(false)
  const [dispatching, setDispatching] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Set when the mission detail route fails on first load — distinguishes
  // "waiting for events…" from "the route is down".
  const [feedError, setFeedError] = useState<string | null>(null)
  // Set when start() is refused because another mission still holds the repo.
  // createMission allows one active mission per repo, so this is the only way
  // back to a usable front door.
  const [blockedBy, setBlockedBy] = useState<string | null>(null)
  const [mission, setMission] = useState<Mission | null>(null)
  const { capability, probeError, reload: reloadCapability } = useDispatchCapability()
  const [tasks, setTasks] = useState<Task[]>([])
  const [events, setEvents] = useState<MissionEvent[]>([])
  const feedRef = useRef<HTMLDivElement>(null)

  const missionId = mission?.id ?? null
  // Which mission the screen is actually showing. A poll that was in flight
  // when a new mission started would otherwise land after the reset and
  // repaint the previous mission's tasks over it.
  const activeIdRef = useRef<string | null>(null)
  useEffect(() => {
    activeIdRef.current = missionId
  }, [missionId])

  // Adopt the repo's active mission on mount.
  //
  // The mission lived only in this component's state, so a reload lost it —
  // survivable while dispatch was the last step, and not survivable now that a
  // mission ends at `awaiting_approval` and goes on holding the repo until
  // someone decides. Without this the gate is unreachable after a refresh and
  // the only symptom is the next start being refused by a mission the screen
  // cannot show. One active mission per repo is createMission's rule, so there
  // is at most one to adopt.
  useEffect(() => {
    let cancelled = false
    const adopt = async () => {
      try {
        // A handoff link (?mission=<id>) names one mission explicitly. It is
        // how a mission planned on a host that cannot dispatch gets picked up
        // on one that can — the plan is only data, so the host that runs it
        // does not have to be the host that planned it. Honoured before the
        // repo's active mission so an explicit request always wins.
        const requested = new URLSearchParams(window.location.search).get('mission')
        if (requested) {
          const one = await fetch(`/api/missions/${requested}`, { cache: 'no-store' })
          if (one.ok) {
            const detail = await one.json()
            if (detail.mission && !cancelled) {
              setMission(detail.mission)
              setTasks(detail.tasks ?? [])
              setEvents(detail.events ?? [])
              return
            }
          }
        }
        const res = await fetch(`/api/missions?repo=${encodeURIComponent(DEFAULT_REPO)}`, { cache: 'no-store' })
        if (!res.ok) return
        const data = await res.json()
        const active = (data.missions ?? []).find(
          (m: Mission) => !TERMINAL_MISSION_STATUSES.includes(m.status),
        )
        if (active && !cancelled) setMission(active)
      } catch {
        /* the front door still works without an adopted mission */
      }
    }
    adopt()
    return () => {
      cancelled = true
    }
  }, [])

  // Live feedback comes from the real mission_events stream via the existing
  // detail route — the same rows the dashboard reads. Nothing is synthesised
  // client-side, so what shows here is exactly what the pipeline recorded.
  // Also the approval gate's refresh hook: landing a merge changes the mission
  // status, and this is what reads it back.
  const refresh = useCallback(async () => {
    if (!missionId) return
    try {
      const res = await fetch(`/api/missions/${missionId}`, { cache: 'no-store' })
      if (!res.ok || activeIdRef.current !== missionId) {
        // Surface a dead route on the first load, so "waiting for events…"
        // doesn't masquerade as "everything is fine".
        if (events.length === 0 && tasks.length === 0) {
          const body = await res.json().catch(() => ({}))
          setFeedError(body.error ?? `could not load mission (${res.status})`)
        }
        return
      }
      const data = await res.json()
      setTasks(data.tasks ?? [])
      setEvents(data.events ?? [])
      setFeedError(null)
      if (data.mission) setMission((m) => (m && data.mission.status !== m.status ? data.mission : m))
    } catch (err) {
      if (events.length === 0 && tasks.length === 0) {
        setFeedError(err instanceof Error ? err.message : 'could not load mission')
      }
    }
  }, [missionId, events.length, tasks.length])

  useEffect(() => {
    if (!missionId) return
    void refresh()
    const timer = setInterval(() => void refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [missionId, refresh])

  useEffect(() => {
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: 'smooth' })
  }, [events.length])

  const start = useCallback(async () => {
    const text = goal.trim()
    if (text.length < 8) { setError('Describe what you want built — at least a sentence.'); return }
    setStarting(true); setError(null); setEvents([]); setTasks([])
    try {
      const res = await fetch('/api/missions/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal: text, modelId }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? 'Could not start the mission.')
        const held = typeof data.error === 'string' ? /\(([0-9a-f-]{36}),/.exec(data.error) : null
        setBlockedBy(held?.[1] ?? null)
        return
      }
      setBlockedBy(null)
      setMission(data.mission)
      setTasks(data.tasks ?? [])
      setGoal('')
    } catch {
      setError('Network error starting the mission.')
    } finally {
      setStarting(false)
    }
  }, [goal, modelId])

  const release = useCallback(async () => {
    if (!blockedBy) return
    const res = await fetch(`/api/missions/${blockedBy}/cancel`, { method: 'POST' })
    if (res.ok) { setBlockedBy(null); setError(null) }
    else setError('Could not cancel the mission holding this repo.')
  }, [blockedBy])

  const dispatch = useCallback(async () => {
    if (!mission) return
    setDispatching(true); setError(null)
    try {
      const res = await fetch(`/api/missions/${mission.id}/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxTasks: 2, maxConcurrent: 1 }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? 'Dispatch failed.')
        // The refusal is already durable as a mission_event; re-reading the
        // probe is what swaps the button for the blocked panel without a
        // reload, so the next press cannot be made in ignorance.
        if (res.status === 501) reloadCapability()
        return
      }
      // 202 means accepted, not finished. Refresh immediately so the first
      // scheduler event lands in the feed rather than up to a poll later —
      // the gap used to look exactly like nothing happening.
      void refresh()
    } catch {
      setError('Network error dispatching.')
    } finally {
      setDispatching(false)
    }
  }, [mission, refresh, reloadCapability])

  // The adopted mission can be wedged (failed tasks, dead dispatch, stuck
  // planning) with no visible way out — the only cancel path used to be the
  // blockedBy banner after a NEW start was refused. This makes the release
  // direct: cancel the mission you are looking at, releasing the repo.
  const cancelMission = useCallback(async () => {
    if (!mission) return
    if (!window.confirm(`Cancel mission "${mission.repo}"? Its task branches stay on disk; the repo is released.`)) return
    setCancelling(true); setError(null)
    try {
      const res = await fetch(`/api/missions/${mission.id}/cancel`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error ?? 'Could not cancel the mission.')
        return
      }
      await refresh()
    } catch {
      setError('Network error cancelling the mission.')
    } finally {
      setCancelling(false)
    }
  }, [mission, refresh])

  const feed = events.map((e) => ({ e, text: describe(e) })).filter((x) => x.text)

  // Derived from the real event stream, not from a flag — a flag would have to
  // be written by the very path that was failing to write anything.
  const neverDispatched = useMemo(
    () =>
      !!mission &&
      mission.status === 'running' &&
      tasks.length > 0 &&
      tasks.every((t) => t.status === 'pending') &&
      !events.some((e) => DISPATCH_ATTEMPTED.has(e.type)),
    [mission, tasks, events],
  )

  const lastBlocked = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].type === 'mission.dispatch_blocked') return events[i]
    }
    return null
  }, [events])

  // A mission blocked earlier, on a host that is not this one. This is the
  // handoff actually working: the plan survived, and the host reading it now
  // can run it.
  const blockedElsewhere =
    !!lastBlocked &&
    !!capability?.canDispatch &&
    lastBlocked.payload?.host !== capability.host

  return (
    <WorkspaceShell
      embedded={embedded}
      icon={Rocket}
      title="command"
      subtitle="describe what you want built · it becomes a real mission and runs the pipeline"
    >
      <div className={`${WORKSPACE_CARD_CLASS} mb-6 p-4`}>
        <textarea
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) start() }}
          rows={3}
          placeholder="e.g. Add a /api/uptime route returning uptimeSeconds, with a Playwright test."
          className="w-full resize-none rounded-lg bg-surface-elevated/70 px-3 py-2.5 font-mono text-xs leading-5 text-foreground placeholder-muted-foreground/50 shadow-sm ring-1 ring-foreground/5 focus:outline-none focus:ring-primary/30"
        />
        <div className="mt-3 flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1.5">
            <p className="font-mono text-[10px] leading-4 text-muted-foreground">
              plans first · you review the task graph before any builder runs
            </p>
            {/* Per-mission model. planMission always took one; nothing exposed
                it, so every mission silently got DEFAULT_MODEL_ID — which is
                how a retired default went unnoticed for two days. */}
            <label className="flex items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                model
              </span>
              <select
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                className="rounded-lg bg-surface-elevated/70 px-2 py-1 font-mono text-[10px] leading-4 text-foreground shadow-sm ring-1 ring-foreground/5 focus:outline-none focus:ring-primary/30"
              >
                {PLANNER_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                    {m.id === DEFAULT_MODEL_ID ? ' (default)' : ''}
                    {m.degraded ? ' · degraded' : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button
            onClick={start}
            disabled={starting || goal.trim().length < 8}
            className="inline-flex items-center gap-2 rounded-lg bg-primary/10 px-3.5 py-2 font-mono text-xs leading-5 text-primary shadow-sm ring-1 ring-primary/20 transition-colors hover:bg-primary/20 disabled:opacity-40"
          >
            {starting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            {starting ? 'planning…' : 'plan mission'}
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-4 flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 font-mono text-xs leading-5 text-destructive shadow-sm ring-1 ring-destructive/20">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
          <span className="flex-1">{error}</span>
          {blockedBy && (
            <button
              onClick={release}
              title="Cancel the mission currently holding this repo"
              className="inline-flex flex-shrink-0 items-center gap-1 rounded-lg bg-destructive/10 px-2 py-1 font-mono text-[10px] leading-4 text-destructive ring-1 ring-destructive/25 transition-colors hover:bg-destructive/20"
            >
              <XCircle className="h-3 w-3" /> cancel it
            </button>
          )}
        </div>
      )}

      <DispatchGate
        capability={capability}
        probeError={probeError}
        missionId={missionId}
        onRetry={reloadCapability}
      />

      {/* A mission that was planned and never run. Persistent, because it is
          derived from the stored event stream rather than from the memory of
          the click that failed — which is the whole point: this survives the
          reload that used to erase every trace of the refusal. */}
      {neverDispatched && (
        <div className="mb-4 flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 shadow-sm ring-1 ring-warning/25">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-warning" />
          <div className="flex-1 font-mono text-xs leading-5 text-warning">
            Planned, never dispatched — all {tasks.length} tasks are still pending and nothing has been handed to the Scheduler.
            {lastBlocked && (
              <span className="mt-1 block text-[11px] leading-5 text-foreground/75">
                Last attempt was blocked on host &quot;{String(lastBlocked.payload?.host ?? '?')}&quot;:{' '}
                {String(lastBlocked.payload?.reason ?? 'no reason recorded')}
              </span>
            )}
            {blockedElsewhere && (
              <span className="mt-1 block text-[11px] leading-5 text-primary">
                This host ({capability?.host}) can run it — press dispatch.
              </span>
            )}
            {!lastBlocked && capability?.canDispatch && (
              <span className="mt-1 block text-[11px] leading-5 text-foreground/75">
                Press dispatch to hand the graph to the Scheduler.
              </span>
            )}
          </div>
        </div>
      )}

      <AnimatePresence>
        {mission && (
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
            {/* Two gates, opposite ends of the same mission. This one holds a
                drafted plan before any CLI is spawned and shows which builder
                each task would go to; the one below holds finished branches
                before they are merged. Each renders only in its own state. */}
            <PlanGate missionId={mission.id} pollMs={POLL_MS} onSettled={refresh} />

            {/* The mission's last step is a human one. Before Batch 10 this
                surface ended at dispatch and the work sat on unmerged branches
                a tab away, so "done" here never meant anything had landed. */}
            <ApprovalGate missionId={mission.id} pollMs={POLL_MS} onSettled={refresh} />

            <div className="grid gap-4 lg:grid-cols-2">
              <div className={`${WORKSPACE_CARD_CLASS} p-4`}>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">task graph</p>
                    <StatusBadge label={mission.status} tone={MISSION_TONE[mission.status]} size="sm" />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => void cancelMission()}
                      disabled={cancelling || TERMINAL_MISSION_STATUSES.includes(mission.status)}
                      title={
                        TERMINAL_MISSION_STATUSES.includes(mission.status)
                          ? `Mission is "${mission.status}" — nothing to cancel`
                          : 'Cancel this mission — releases the repo so a new mission can start'
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-destructive/10 px-2.5 py-1.5 font-mono text-[11px] leading-4 text-destructive shadow-sm ring-1 ring-destructive/25 transition-colors hover:bg-destructive/20 disabled:opacity-40"
                    >
                      {cancelling ? <Loader2 className="h-3 w-3 animate-spin" /> : <XCircle className="h-3 w-3" />} cancel
                    </button>
                    <button
                      onClick={dispatch}
                      disabled={
                        dispatching ||
                        tasks.length === 0 ||
                        mission.status !== 'running' ||
                        capability?.canDispatch === false
                      }
                      title={
                        capability?.canDispatch === false
                          ? `Host "${capability.host}" cannot dispatch — ${capability.blocker?.message ?? 'no builders here'}`
                          : mission.status === 'running'
                            ? `Hand the graph to the Scheduler on "${capability?.host ?? 'this host'}" — real builder CLIs, real checkout`
                            : `Mission is "${mission.status}" — approve the plan above before it can be dispatched`
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-primary/10 px-2.5 py-1.5 font-mono text-[11px] leading-4 text-primary shadow-sm ring-1 ring-primary/20 transition-colors hover:bg-primary/20 disabled:opacity-40"
                    >
                      {dispatching ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />} dispatch
                    </button>
                  </div>
                </div>
                <p className="mb-3 font-mono text-[11px] leading-5 text-foreground/80">{mission.goal}</p>
                <div className="flex flex-col gap-2">
                  {tasks.map((t, i) => (
                    <div key={t.id} className={`${WORKSPACE_INSET_CLASS} flex items-start justify-between gap-3 px-3 py-2`}>
                      <p className="font-mono text-[11px] leading-5 text-foreground/90">
                        <span className="text-muted-foreground">{i + 1}. </span>{t.title}
                      </p>
                      <StatusBadge label={t.status} tone={TASK_TONE[t.status]} size="sm" />
                    </div>
                  ))}
                </div>
              </div>

              <div className={`${WORKSPACE_CARD_CLASS} flex max-h-[26rem] flex-col p-4`}>
                <p className="mb-3 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  live · mission_events
                </p>
                <div ref={feedRef} className="flex flex-col gap-1.5 overflow-y-auto">
                  {feed.length === 0 && !feedError && (
                    <p className="font-mono text-[11px] leading-5 text-muted-foreground/60">waiting for events…</p>
                  )}
                  {feedError && (
                    <p className="font-mono text-[11px] leading-5 text-destructive">{feedError}</p>
                  )}
                  {feed.map(({ e, text }) => (
                    <motion.div
                      key={e.id}
                      initial={{ opacity: 0, x: -6 }}
                      animate={{ opacity: 1, x: 0 }}
                      className="flex items-baseline gap-2 font-mono text-[10px] leading-5"
                    >
                      <span className="flex-shrink-0 text-muted-foreground/50">{e.ts.slice(11, 19)}</span>
                      <span className="text-foreground/85">{text}</span>
                    </motion.div>
                  ))}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </WorkspaceShell>
  )
}
