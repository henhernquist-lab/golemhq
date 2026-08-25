// WorkspaceState — the integration boundary between Golem HQ's workspace
// surfaces and The Atelier (src/components/room).
//
// One client-side store, same house pattern as agent-presence.ts and
// golem-signals.ts: useSyncExternalStore over a module-level value, no state
// library, server snapshots inert.
//
// Data sources — every field traces to an endpoint another surface already
// reads. Nothing here is a second truth:
//   GET /api/agency          → roster + last 60 real mission_events
//   GET /api/missions        → authoritative mission statuses (chat-filtered)
//   GET /api/activity/recent → usage recency + real Cruise failure  (shared
//                              with the homepage Live Activity widget)
//   GET /api/usage?range=today → today's top model + request count (Usage page)
//   localStorage golem.drive.terminals.v3 → read-only view of open terminal
//     panes; drive-terminal-workspace.tsx owns that key, we only parse it.
//
// Per-agent "what are they doing" is derived with deriveAgentActivity() from
// src/lib/missions/agent-live-state.ts — the exact derivation Agency uses, so
// the Atelier and the Agency tab cannot disagree.
//
// Rerender discipline: listeners fire only when a poll produces a changed
// snapshot (>= POLL_MS apart). High-frequency consumers (useFrame) must use
// getWorkspaceSnapshot() imperatively and never subscribe per-frame. Terminal
// output bytes and other hot streams must never be written here — discrete
// transitions only.

import { useSyncExternalStore } from 'react'
import { deriveAgentActivity, agentOf, type AgentLiveState } from './missions/agent-live-state'
import type { MissionEvent } from './missions/types'

export type { AgentLiveState }

/** Coarse work phase the Atelier renders. Derived, never fabricated. */
export type WorkspacePhase =
  | 'idle'
  | 'thinking'
  | 'planning'
  | 'coding'
  | 'running'
  | 'waiting'
  | 'success'
  | 'error'

type SourceState = 'pending' | 'ok' | 'fail'

export interface WorkspaceAgentLive {
  id: string
  name: string
  layer: 1 | 2 | 3
  enabled: boolean
  /** Real live state derived from mission_events by agent-live-state.ts. */
  live: AgentLiveState
  /** Human line from that agent's most recent real event. */
  detail: string | null
  lastEventAt: string | null
  /** Real task title from the newest task event payload carrying one. */
  currentTaskTitle: string | null
}

export interface WorkspaceMissionLive {
  id: string
  repo: string
  goal: string
  status: string
  updatedAt: string
}

export interface WorkspaceSnapshot {
  ready: boolean
  version: number
  /** When the VISIBLE data was last fetched (excluded from change detection). */
  fetchedAt: string | null
  sources: { agency: SourceState; missions: SourceState; activity: SourceState; usage: SourceState }
  phase: WorkspacePhase
  agents: WorkspaceAgentLive[]
  /** Missions currently in flight, newest first. */
  activeMissions: WorkspaceMissionLive[]
  /** Mission completed within COMPLETION_WINDOW_MS, else null. */
  recentlyCompleted: WorkspaceMissionLive | null
  activity: {
    mode: string | null
    modelLabel: string | null
    at: string | null
    isActive: boolean
    errorReason: string | null
    errorSource: string | null
  } | null
  usageToday: { topModel: string | null; requests: number | null } | null
  /** Read-only view of the Drive terminal pane records for this browser. */
  terminals: { count: number; names: string[] }
  /** Last workspace tab persisted by /forge ('command'|'forge'|'missions'|'agency'). */
  workspaceTab: string | null
  /** Missions in the latest /api/missions payload (the API's tracked set). */
  missionCount: number | null
  /**
   * Status of the most recently touched task in the focus mission, straight
   * from the newest task.status_changed payload (`to`). Null when no status
   * change is in the window — never inferred from progress counts.
   */
  activeTaskStatus: string | null
  /**
   * Real completion ratio over the newest active mission's tasks, derived
   * from mission_events (task.created vs latest task.status_changed=complete).
   * Null when no active mission or no task-creation events in the window —
   * never estimated.
   */
  taskProgress: { completed: number; total: number } | null
  /** Newest real mission_event across all missions, else null before first poll. */
  latestEvent: { type: string; ts: string; agent: string | null } | null
  /**
   * The raw mission_events window (last 60, newest first) exactly as
   * /api/agency returned it — the same array per-agent derivations below
   * consume. Exposed so room-level lenses (thought streams) can bucket by
   * agent without a second fetch. Empty before the first successful poll.
   */
  timeline: MissionEvent[]
}

// ── Timing constants ─────────────────────────────────────────────────

const POLL_MS = 6000
const USAGE_POLL_EVERY = 4 // ~24s — slow-moving summary
/** A builder failure only counts as an error state while fresh. */
const AGENT_ERROR_WINDOW_MS = 10 * 60 * 1000
/** A mission failure counts as an error state while fresh. */
const MISSION_ERROR_WINDOW_MS = 2 * 60 * 1000
/** A completion reads as success for this long after it lands. */
const COMPLETION_WINDOW_MS = 90 * 1000
/**
 * Surface pushes (pushWorkspacePhase) expire after this — mirrors
 * live-workspace.tsx's 90s heartbeat-staleness window. A dead push cannot
 * stick forever; polling reasserts reality within one tick of expiry.
 */
const PUSH_TTL_MS = 90 * 1000

// ── Store internals ──────────────────────────────────────────────────

export const EMPTY_SNAPSHOT: WorkspaceSnapshot = {
  ready: false,
  version: 0,
  fetchedAt: null,
  sources: { agency: 'pending', missions: 'pending', activity: 'pending', usage: 'pending' },
  phase: 'idle',
  agents: [],
  activeMissions: [],
  recentlyCompleted: null,
  activity: null,
  usageToday: null,
   terminals: { count: 0, names: [] },
   workspaceTab: null,
   missionCount: null,
   activeTaskStatus: null,
   taskProgress: null,
   latestEvent: null,
   timeline: [],
}

let snapshot: WorkspaceSnapshot = EMPTY_SNAPSHOT
let version = 0
let pollTimer: ReturnType<typeof setInterval> | null = null
let pollCount = 0
let refcount = 0
let inFlight = false
const listeners = new Set<() => void>()

interface PhasePush {
  phase: WorkspacePhase
  until: number
}
let push: PhasePush | null = null

function notifyIfChanged(next: WorkspaceSnapshot): void {
  const prev = snapshot
  // fetchedAt is deliberately NOT compared: it advances every poll by
  // construction, so counting it would bump the version (and re-render
  // every consumer) even when no data changed. It means "when the visible
  // data was fetched", not "when we last polled".
  if (
    prev.ready === next.ready &&
    prev.phase === next.phase &&
    JSON.stringify(prev.sources) === JSON.stringify(next.sources) &&
    JSON.stringify(prev.agents) === JSON.stringify(next.agents) &&
    JSON.stringify(prev.activeMissions) === JSON.stringify(next.activeMissions) &&
    JSON.stringify(prev.recentlyCompleted) === JSON.stringify(next.recentlyCompleted) &&
    JSON.stringify(prev.activity) === JSON.stringify(next.activity) &&
    JSON.stringify(prev.usageToday) === JSON.stringify(next.usageToday) &&
    JSON.stringify(prev.terminals) === JSON.stringify(next.terminals) &&
    prev.workspaceTab === next.workspaceTab &&
    prev.missionCount === next.missionCount &&
    prev.activeTaskStatus === next.activeTaskStatus &&
    JSON.stringify(prev.taskProgress) === JSON.stringify(next.taskProgress) &&
    JSON.stringify(prev.latestEvent) === JSON.stringify(next.latestEvent) &&
    JSON.stringify(prev.timeline) === JSON.stringify(next.timeline)
  ) {
    return
  }
  version += 1
  snapshot = { ...next, version }
  for (const l of listeners) l()
}

// ── Fetch + compose ──────────────────────────────────────────────────

interface AgencyEventLike {
  id?: unknown
  missionId?: unknown
  taskId?: unknown
  ts: string
  type: string
  payload?: Record<string, unknown> | null
}

async function fetchJson(url: string): Promise<unknown | null> {
  try {
    const r = await fetch(url)
    if (!r.ok) return null
    return await r.json()
  } catch {
    return null
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function bool(v: unknown): boolean {
  return v === true
}

/** Task titles come from real event payloads only (`task.created` et al). */
function currentTaskTitle(events: AgencyEventLike[]): string | null {
  for (const e of events) {
    const p = isRecord(e.payload) ? e.payload : {}
    if (typeof p.title === 'string' && p.title.trim()) return p.title.trim()
  }
  return null
}

function readTerminals(): { count: number; names: string[] } {
  if (typeof window === 'undefined') return { count: 0, names: [] }
  try {
    const raw =
      window.localStorage.getItem('golem.drive.terminals.v3') ??
      window.localStorage.getItem('golem.drive.terminals.v2')
    if (!raw) return { count: 0, names: [] }
    const parsed = JSON.parse(raw) as { records?: unknown }
    const records = Array.isArray(parsed.records) ? parsed.records.filter(isRecord) : []
    const names = records
      .map((r) => (typeof r.name === 'string' ? r.name : null))
      .filter((n): n is string => n !== null)
      .slice(0, 8)
    return { count: records.length, names }
  } catch {
    return { count: 0, names: [] }
  }
}

function readWorkspaceTab(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return str(window.localStorage.getItem('golem.workspace.tab'))
  } catch {
    return null
  }
}

async function poll(): Promise<void> {
  if (inFlight) return
  inFlight = true
  try {
    pollCount += 1
    const wantUsage = pollCount % USAGE_POLL_EVERY === 1

    const [agencyRes, missionsRes, activityRes, usageRes] = await Promise.all([
      fetchJson('/api/agency'),
      fetchJson('/api/missions'),
      fetchJson('/api/activity/recent'),
      wantUsage ? fetchJson('/api/usage?range=today') : Promise.resolve(undefined),
    ])

    notifyIfChanged(
      composeWorkspaceSnapshot(
        snapshot,
        { agency: agencyRes, missions: missionsRes, activity: activityRes, usage: usageRes ?? null },
        { wantUsage, push },
      ),
    )
  } finally {
    inFlight = false
  }
}

// ── Snapshot composition (pure, unit-testable against live payloads) ──

export interface RawSourceResponses {
  agency: unknown
  missions: unknown
  activity: unknown
  usage: unknown
}

/**
 * Turns raw endpoint responses into a WorkspaceSnapshot. Pure — the network
 * layer never leaks in here, which is what lets the composition be verified
 * against captured production payloads.
 */
export function composeWorkspaceSnapshot(
  prev: WorkspaceSnapshot,
  raw: RawSourceResponses,
  opts: { wantUsage: boolean; push?: PhasePush | null } = { wantUsage: true },
): WorkspaceSnapshot {
  const { agency: agencyRes, missions: missionsRes, activity: activityRes, usage: usageRes } = raw

  const sources = {
    agency: (isRecord(agencyRes) ? 'ok' : 'fail') as SourceState,
    missions: (isRecord(missionsRes) ? 'ok' : 'fail') as SourceState,
    activity: (isRecord(activityRes) ? 'ok' : 'fail') as SourceState,
    usage: (opts.wantUsage ? (isRecord(usageRes) ? 'ok' : 'fail') : prev.sources.usage) as SourceState,
  }

  // ── Agents + their live state (same derivation as the Agency tab) ──
  // The raw event timeline is shaped once and shared by the per-agent
  // derivation, task progress and latest-event below.
  const agencyOk = isRecord(agencyRes)
  const rawActivity =
    agencyOk && Array.isArray(agencyRes.activity) ? agencyRes.activity.filter(isRecord) : []
  const timeline: MissionEvent[] = rawActivity.map((e) => ({
    id: typeof e.id === 'string' ? e.id : '',
    missionId: typeof e.missionId === 'string' ? e.missionId : '',
    taskId: typeof e.taskId === 'string' ? e.taskId : null,
    ts: typeof e.ts === 'string' ? e.ts : '',
    type: typeof e.type === 'string' ? e.type : '',
    payload: isRecord(e.payload) ? e.payload : {},
  }))

  let agents: WorkspaceAgentLive[] = prev.agents
  if (agencyOk && Array.isArray(agencyRes.agents)) {
    const rawAgents = agencyRes.agents.filter(isRecord)
    agents = rawAgents.map((a) => {
      const name = str(a.name) ?? 'unknown'
      const live = deriveAgentActivity(name, timeline)
      return {
        id: str(a.id) ?? name,
        name,
        layer: (num(a.layer) ?? 2) as 1 | 2 | 3,
        enabled: bool(a.enabled),
        live: live.state,
        detail: live.detail,
        lastEventAt: live.lastEventAt,
        currentTaskTitle: currentTaskTitle(live.events),
      }
    })
  }

  // ── Missions ──
  let activeMissions: WorkspaceMissionLive[] = prev.activeMissions
  let recentlyCompleted: WorkspaceMissionLive | null = prev.recentlyCompleted
  let missionCount = prev.missionCount
  if (isRecord(missionsRes) && Array.isArray(missionsRes.missions)) {
    const all = missionsRes.missions.filter(isRecord).map((m) => ({
      id: str(m.id) ?? '',
      repo: str(m.repo) ?? '',
      goal: str(m.goal) ?? '',
      status: str(m.status) ?? '',
      updatedAt: str(m.updatedAt) ?? '',
    }))
    missionCount = all.length
    activeMissions = all
      .filter((m) => ['planning', 'running', 'awaiting_approval'].includes(m.status))
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
    recentlyCompleted =
      all.find(
        (m) =>
          m.status === 'completed' &&
          m.updatedAt &&
          Date.now() - new Date(m.updatedAt).getTime() < COMPLETION_WINDOW_MS,
      ) ?? null
  }

  // ── Recent activity ──
  let activity = prev.activity
  if (isRecord(activityRes)) {
    const err = isRecord(activityRes.error) ? activityRes.error : null
    activity = {
      mode: str(activityRes.mode),
      modelLabel: str(activityRes.modelLabel),
      at: str(activityRes.at),
      isActive: bool(activityRes.isActive),
      errorReason: err ? str(err.reason) : null,
      errorSource: err ? str(err.source) : null,
    }
  }

  // ── Usage today ──
  let usageToday = prev.usageToday
  if (isRecord(usageRes)) {
    const summary = isRecord(usageRes.summary) ? usageRes.summary : {}
    const breakdown = isRecord(usageRes.breakdown) ? usageRes.breakdown : {}
    const models = Array.isArray(breakdown.model) ? breakdown.model.filter(isRecord) : []
    usageToday = { topModel: models.length > 0 ? str(models[0].label) : null, requests: num(summary.requests) }
  }

  // Mission failures are invisible in the active list by construction, so
  // they are checked against every mission while fresh.
  const now = Date.now()
  let missionFailureRecent = false
  if (isRecord(missionsRes) && Array.isArray(missionsRes.missions)) {
    for (const m of missionsRes.missions) {
      if (!isRecord(m) || str(m.status) !== 'failed') continue
      const at = str(m.updatedAt)
      if (at && now - new Date(at).getTime() < MISSION_ERROR_WINDOW_MS) {
        missionFailureRecent = true
        break
      }
    }
  }

  // ── Task progress — real event counts, never estimates ──────────
  // Scope: the newest active mission. A task counts when a task.created
  // row carries its id; it is complete when that task's NEWEST
  // status_changed says so (same 'complete' vocabulary agent-live-state
  // uses). No creations seen → null (the 60-event window may predate them).
  let taskProgress = prev.taskProgress
  let activeTaskStatus = prev.activeTaskStatus
  if (agencyOk) {
    const focusMissionId = activeMissions[0]?.id ?? null
    const created = new Set<string>()
    const statusByTask = new Map<string, string>()
    // Newest status change in the focus mission — the timeline is
    // newest-first (same ordering currentTaskTitle relies on).
    let newestStatusTo: string | null = null
    if (focusMissionId) {
      for (const e of timeline) {
        if (e.missionId !== focusMissionId || !e.taskId) continue
        if (e.type === 'task.created') created.add(e.taskId)
        if (e.type === 'task.status_changed') {
          const to = e.payload.to
          if (typeof to === 'string') {
            if (newestStatusTo === null) newestStatusTo = to
            statusByTask.set(e.taskId, to)
          }
        }
      }
    }
    let completed = 0
    for (const id of created) {
      if (statusByTask.get(id) === 'complete') completed += 1
    }
    taskProgress = created.size > 0 ? { total: created.size, completed } : null
    activeTaskStatus = newestStatusTo
  }

  // ── Latest event — newest real mission_event, any mission ───────
  let latestEvent = prev.latestEvent
  if (agencyOk) {
    const newest = timeline.reduce<MissionEvent | null>(
      (acc, e) => (!acc || e.ts > acc.ts ? e : acc),
      null,
    )
    latestEvent = newest
      ? { type: newest.type, ts: newest.ts, agent: agentOf(newest) }
      : null
  }

  const phase = deriveWorkspacePhase({
    now,
    push: opts.push ?? null,
    agents,
    activeMissions,
    recentlyCompleted,
    activity,
    missionFailureRecent,
  })

  return {
    ready: sources.agency === 'ok' || sources.missions === 'ok' || sources.activity === 'ok',
    version: 0, // stamped by notifyIfChanged
    fetchedAt: new Date().toISOString(),
    sources,
    phase,
    agents,
    activeMissions,
    recentlyCompleted,
    activity,
    usageToday,
    terminals: readTerminals(),
    workspaceTab: readWorkspaceTab(),
    missionCount,
    activeTaskStatus,
    taskProgress,
    latestEvent,
    timeline,
  }
}

function ensurePolling(): void {
  refcount += 1
  if (pollTimer || typeof window === 'undefined') return
  void poll()
  pollTimer = setInterval(() => {
    // Expired pushes drop out on the next derive — no timer needed for them.
    void poll()
  }, POLL_MS)
}

function releasePolling(): void {
  refcount = Math.max(0, refcount - 1)
  if (refcount > 0 || !pollTimer) return
  clearInterval(pollTimer)
  pollTimer = null
}

// ── Phase derivation (pure, unit-testable) ───────────────────────────

export interface PhaseInput {
  now: number
  push: PhasePush | null
  agents: Pick<WorkspaceAgentLive, 'live' | 'layer' | 'lastEventAt'>[]
  activeMissions: Pick<WorkspaceMissionLive, 'status'>[]
  recentlyCompleted: Pick<WorkspaceMissionLive, 'status' | 'updatedAt'> | null
  activity: { mode: string | null; isActive: boolean; errorReason: string | null } | null
  /** A mission row flipped to failed within MISSION_ERROR_WINDOW_MS. */
  missionFailureRecent: boolean
}

/**
 * Precedence, highest first — every input is a real signal:
 *   1. error       — recent Cruise failure, or a fresh agent/mission failure
 *   2. waiting     — a mission is awaiting approval
 *   3. planning    — an orchestrator is mid-run, or a mission is planning
 *   4. coding      — a builder/validator is mid-run
 *   5. running     — a mission is in flight without finer per-agent signal
 *   6. thinking    — recent non-drive model usage (chat/lab/learn/scribe)
 *   7. coding      — recent drive model usage
 *   8. success     — a mission completed moments ago
 *   9. idle
 * A valid surface push overrides everything except 'error': optimism from a
 * workspace surface never masks a real failure.
 */
export function deriveWorkspacePhase(input: PhaseInput): WorkspacePhase {
  const { now, push: p, agents, activeMissions, recentlyCompleted, activity, missionFailureRecent } = input

  if (activity?.errorReason) return 'error'
  const failedAgent = agents.some(
    (a) => a.live === 'failed' && a.lastEventAt && now - new Date(a.lastEventAt).getTime() < AGENT_ERROR_WINDOW_MS,
  )
  if (failedAgent || missionFailureRecent) return 'error'

  if (p && p.until > now && p.phase !== 'error') return p.phase

  if (activeMissions.some((m) => m.status === 'awaiting_approval')) return 'waiting'

  const runningAgent = agents.find((a) => a.live === 'running' || a.live === 'validating')
  if (runningAgent) return runningAgent.layer === 1 ? 'planning' : 'coding'

  if (activeMissions.some((m) => m.status === 'planning')) return 'planning'
  if (activeMissions.some((m) => m.status === 'running')) return 'running'

  if (activity?.isActive && activity.mode) {
    switch (activity.mode) {
      case 'chat':
      case 'lab':
      case 'learn':
      case 'scribe':
        return 'thinking'
      case 'drive':
        return 'coding'
      case 'cruise':
        return 'running'
      default:
        break
    }
  }

  if (
    recentlyCompleted &&
    recentlyCompleted.status === 'completed' &&
    now - new Date(recentlyCompleted.updatedAt).getTime() < COMPLETION_WINDOW_MS
  ) {
    return 'success'
  }

  return 'idle'
}

// ── Public API ───────────────────────────────────────────────────────

export function getWorkspaceSnapshot(): WorkspaceSnapshot {
  return snapshot
}

/**
 * The model a surface may honestly present as "in use".
 *
 * Two sources, both gated on freshness:
 *   1. /api/activity/recent's modelLabel — only while isActive (the API's own
 *      5-minute window). usage_log rows persist forever and are written in
 *      stream onFinish only, so an old row names whatever ran hours ago;
 *      presenting it as current is how the Room ended up advertising a
 *      provider-retired model that now 404s.
 *   2. Today's top model — only when today actually has >0 requests.
 * Null when neither justifies a label — never fall back to a stale name.
 */
export function currentModelOf(snap: WorkspaceSnapshot): string | null {
  if (snap.activity?.isActive && snap.activity.modelLabel) return snap.activity.modelLabel
  const usage = snap.usageToday
  if (usage && usage.requests !== null && usage.requests > 0 && usage.topModel) {
    return usage.topModel
  }
  return null
}

export function subscribeWorkspaceState(listener: () => void): () => void {
  listeners.add(listener)
  ensurePolling()
  return () => {
    listeners.delete(listener)
    releasePolling()
  }
}

/**
 * Instant phase override for surfaces that know something before the next
 * poll (e.g. forge starting a run). Expires after ttlMs so a dead surface
 * cannot hold the Atelier hostage — polling reasserts reality afterwards.
 * A derived 'error' always outranks a push.
 */
export function pushWorkspacePhase(phase: Exclude<WorkspacePhase, 'idle'>, ttlMs: number = PUSH_TTL_MS): void {
  push = { phase, until: Date.now() + ttlMs }
  void poll()
}

function subscribeExternalStore(cb: () => void): () => void {
  // useSyncExternalStore subscription doubles as the polling refcount, so the
  // store polls exactly while someone is listening.
  return subscribeWorkspaceState(cb)
}

export function useWorkspaceSnapshot(): WorkspaceSnapshot {
  return useSyncExternalStore(subscribeExternalStore, getWorkspaceSnapshot, () => EMPTY_SNAPSHOT)
}

/** Primitive selector — components re-render only when the phase changes. */
export function useWorkspacePhase(): WorkspacePhase {
  return useSyncExternalStore(
    subscribeExternalStore,
    () => snapshot.phase,
    () => 'idle' as const,
  )
}
