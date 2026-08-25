// thought-stream — the Atelier's live "what is the agent doing right now" feed.
//
// DATA CONTRACT (verified against the pipeline, do not weaken):
// Builder CLIs run headless through runHeadless(), which buffers stdout
// privately until completion. NO reasoning tokens, NO streamed tool calls,
// NO stdout tail exist anywhere for a running mission task. What IS real
// is mission_events — lifecycle records written by the orchestrator:
// task pickup, instructions size, MCP grants, worktree file lists,
// validator check results, failures with exit codes, completions.
//
// Everything this module derives comes from those payloads verbatim.
// It never synthesizes reasoning prose, never invents files, never
// guesses progress between events. When nothing new has happened, the
// stream simply does not grow — silence is rendered as silence.
//
// Pure functions only: timeline in, streams out. No fetching, no clocks
// beyond an optional `nowMs` parameter, no React.

import type { MissionEvent } from '../../lib/missions/types'
import { agentOf } from '../../lib/missions/agent-live-state'

/** Line categories — each maps to one color/glyph in the painter. */
export type ThoughtKind = 'task' | 'run' | 'file' | 'check' | 'error' | 'done' | 'info'

export interface ThoughtLine {
  /** Stable per-event identity so React/painters can diff cheaply. */
  id: string
  kind: ThoughtKind
  /** Real payload text, already clamped. Never fabricated. */
  text: string
  /** HH:MM of the event, preformatted; null when the event had no ts. */
  stamp: string | null
}

export interface ThoughtStream {
  /** Agent name exactly as mission_events attribute it (payload.agent). */
  agentName: string
  /** Only live states produce streams; idle agents produce none. */
  state: 'running' | 'validating' | 'failed'
  /** Real task title from the newest task.created in the window. */
  taskTitle: string | null
  /** ISO ts of the event that started the current run, for elapsed time. */
  sinceTs: string | null
  /** Oldest → newest, capped at MAX_LINES. */
  lines: ThoughtLine[]
}

/** Rows kept per stream — sized for the monitor screen, not a log console. */
export const MAX_LINES = 9

/**
 * A fresh failure stays visible this long after its last event, then the
 * agent counts as quiet and its terminal disappears. Mirrors the
 * MISSION_ERROR_WINDOW vocabulary rather than inventing a new one.
 */
export const FAILED_TTL_MS = 2 * 60 * 1000

interface Bucket {
  agentName: string
  newestTs: string
  lines: ThoughtLine[]
  state: ThoughtStream['state']
  stateAt: string
  taskTitle: string | null
  sinceTs: string | null
}

function clamp(text: string, max = 96): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

function stampOf(e: MissionEvent): string | null {
  if (!e.ts) return null
  const d = new Date(e.ts)
  if (Number.isNaN(d.getTime())) return null
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function baseName(path: string): string {
  const i = path.lastIndexOf('/')
  return i >= 0 ? path.slice(i + 1) : path
}

function num(p: Record<string, unknown>, k: string): number | null {
  const v = p[k]
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function str(p: Record<string, unknown>, k: string): string | null {
  const v = p[k]
  return typeof v === 'string' && v.length > 0 ? v : null
}

function bool(p: Record<string, unknown>, k: string): boolean {
  return p[k] === true
}

function seconds(ms: number | null): string | null {
  if (ms === null) return null
  return ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60_000)}m${String(Math.round((ms % 60_000) / 1000)).padStart(2, '0')}s`
}

/**
 * One event → zero or more lines. Returns [] for event types the stream
 * cannot say anything true about (the event-describe.ts convention:
 * unknown renders nothing).
 */
function linesFor(e: MissionEvent): Array<{ kind: ThoughtKind; text: string }> {
  const p = (e.payload ?? {}) as Record<string, unknown>
  switch (e.type) {
    case 'task.created': {
      const title = str(p, 'title')
      return title ? [{ kind: 'task', text: clamp(title, 72) }] : []
    }
    case 'task.status_changed': {
      const out: Array<{ kind: ThoughtKind; text: string }> = []
      const to = str(p, 'to')
      if (to === 'running') out.push({ kind: 'run', text: 'picked up task' })
      else if (to === 'validating') out.push({ kind: 'run', text: 'validators running' })
      else if (to === 'complete') out.push({ kind: 'done', text: 'task complete' })
      else if (to === 'failed')
        out.push({ kind: 'error', text: clamp(str(p, 'error') ?? 'task failed', 88) })
      else if (to) out.push({ kind: 'info', text: `status → ${to}` })
      const rationale = str(p, 'rationale')
      if (rationale && to !== 'failed') out.push({ kind: 'info', text: clamp(rationale, 80) })
      return out
    }
    case 'task.instructions': {
      const chars = num(p, 'chars')
      return chars !== null ? [{ kind: 'info', text: `briefing received · ${chars} chars` }] : []
    }
    case 'task.mcp': {
      const requested = num(p, 'requested') ?? 0
      if (requested <= 0) return []
      const granted = num(p, 'granted') ?? 0
      return [{ kind: 'info', text: `mcp tools ${granted}/${requested}` }]
    }
    case 'task.worktree': {
      const out: Array<{ kind: ThoughtKind; text: string }> = []
      const files = Array.isArray(p.files) ? p.files.filter((f): f is string => typeof f === 'string') : []
      for (const f of files.slice(0, 3)) out.push({ kind: 'file', text: baseName(f) })
      const extra = files.length - Math.min(files.length, 3)
      if (extra > 0) out.push({ kind: 'file', text: `… ${extra} more` })
      if (files.length === 0) {
        const count = num(p, 'fileCount')
        if (count !== null) out.push({ kind: 'file', text: `${count} file${count === 1 ? '' : 's'} touched` })
        else if (bool(p, 'unknown')) out.push({ kind: 'file', text: 'changes outside worktree' })
      }
      if (bool(p, 'committed')) {
        const sha = str(p, 'headAfter')
        out.push({ kind: 'done', text: sha ? `committed ${sha.slice(0, 7)}` : 'committed' })
      }
      return out
    }
    case 'task.validated': {
      const out: Array<{ kind: ThoughtKind; text: string }> = []
      const checks = Array.isArray(p.checks)
        ? p.checks.filter(
            (c): c is { name?: unknown; status?: unknown } => typeof c === 'object' && c !== null,
          )
        : []
      for (const c of checks.slice(0, 4)) {
        const name = typeof c.name === 'string' ? c.name : 'check'
        const ok = c.status === 'pass'
        out.push({ kind: ok ? 'check' : 'error', text: `${ok ? '✓' : '✗'} ${clamp(name, 40)}` })
      }
      const passed = bool(p, 'passed')
      if (checks.length > 0 || p.passed !== undefined)
        out.push({ kind: passed ? 'done' : 'error', text: passed ? 'validation passed' : 'validation failed' })
      return out
    }
    case 'scheduler.task_failed': {
      const exit = num(p, 'exitCode')
      const err = str(p, 'error')
      return [{ kind: 'error', text: clamp(`exit ${exit ?? '?'}${err ? ` — ${err}` : ''}`, 88) }]
    }
    case 'task.result_recorded': {
      const dur = seconds(num(p, 'durationMs'))
      if (bool(p, 'success')) return [{ kind: 'done', text: dur ? `result recorded · ${dur}` : 'result recorded' }]
      return [{ kind: 'error', text: 'result recorded · unsuccessful' }]
    }
    case 'scheduler.wave_dispatched': {
      const tasks = Array.isArray(p.tasks) ? p.tasks.length : num(p, 'concurrency')
      return [
        {
          kind: 'run',
          text: typeof tasks === 'number' ? `dispatched wave · ${tasks} task${tasks === 1 ? '' : 's'}` : 'dispatched wave',
        },
      ]
    }
    case 'planner.completed': {
      const n = num(p, 'taskCount')
      return [{ kind: 'info', text: n !== null ? `plan ready · ${n} tasks` : 'plan ready' }]
    }
    default:
      return []
  }
}

function applyEvent(b: Bucket, e: MissionEvent): void {
  const p = (e.payload ?? {}) as Record<string, unknown>

  // State transition first — the newest one wins, mirroring
  // deriveAgentActivity's newest-first scan.
  if (e.type === 'task.status_changed' || e.type === 'scheduler.task_failed') {
    const to = str(p, 'to')
    if (e.type === 'scheduler.task_failed' || to === 'failed') {
      b.state = 'failed'
      b.stateAt = e.ts
    } else if (to === 'running') {
      b.state = 'running'
      b.stateAt = e.ts
      if (!b.sinceTs) b.sinceTs = e.ts
    } else if (to === 'validating') {
      b.state = 'validating'
      b.stateAt = e.ts
    } else if (to === 'complete') {
      b.state = 'running' // interim; the final pass decides visibility
      b.stateAt = e.ts
    }
  }

  if (e.type === 'task.created') {
    const title = str(p, 'title')
    if (title) b.taskTitle = title
  }

  for (const l of linesFor(e)) {
    const id = `${e.id || ''}|${e.type}|${l.kind}|${l.text}`
    const prev = b.lines[b.lines.length - 1]
    // Repeated broadcasts re-deliver identical rows; collapse them.
    if (prev && prev.text === l.text && prev.kind === l.kind) continue
    b.lines.push({ id, kind: l.kind, text: l.text, stamp: stampOf(e) })
  }

  if (b.lines.length > MAX_LINES * 3) {
    b.lines = b.lines.slice(-MAX_LINES * 3)
  }
  if (e.ts > b.newestTs) b.newestTs = e.ts
}

function finishBucket(b: BucketInternal, nowMs: number): ThoughtStream | null {
  // Idle/quiet agents render nothing — the room must not fill with
  // empty terminals. Completion decays to invisible immediately; a
  // failure lingers briefly (FAILED_TTL_MS) so the error is readable.
  if (b.state === 'failed') {
    const at = new Date(b.stateAt).getTime()
    if (Number.isNaN(at) || nowMs - at > FAILED_TTL_MS) return null
  } else if (b.lastTransition === 'complete' || b.lines.length === 0) {
    return null
  }

  return {
    agentName: b.agentName,
    state: b.state,
    taskTitle: b.taskTitle,
    sinceTs: b.sinceTs,
    lines: b.lines.slice(-MAX_LINES),
  }
}

// Bucket carries the extra transition bookkeeping finishBucket needs to
// decide liveness; one shape, single-source.
interface BucketInternal extends Bucket {
  /** The newest task.status_changed target seen, or null. */
  lastTransition: string | null
}

/**
 * Derives live thought streams (oldest→newest lines per busy agent) from
 * the raw mission_events window. Ordered freshest failure first, then by
 * most recent activity — so streams[0] is the agent the Room renders,
 * matching what Golem's visual state treats as current.
 */
export function deriveThoughtStreams(timeline: MissionEvent[], nowMs: number = Date.now()): ThoughtStream[] {
  const buckets = new Map<string, BucketInternal>()

  // Oldest-first processing so lines append chronologically.
  const ordered = [...timeline].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))

  for (const e of ordered) {
    const name = agentOf(e)
    if (!name) continue
    let b = buckets.get(name)
    if (!b) {
      b = {
        agentName: name,
        newestTs: e.ts,
        lines: [],
        state: 'running',
        stateAt: e.ts,
        taskTitle: null,
        sinceTs: null,
        lastTransition: null,
      }
      buckets.set(name, b)
    }

    applyEvent(b, e)

    if (e.type === 'task.status_changed') {
      const to = str((e.payload ?? {}) as Record<string, unknown>, 'to')
      if (to) b.lastTransition = to
    } else if (e.type === 'scheduler.task_failed') {
      b.lastTransition = 'failed'
    }
  }

  const streams: ThoughtStream[] = []
  for (const b of buckets.values()) {
    const s = finishBucket(b, nowMs)
    if (s) streams.push(s)
  }

  const recency = (s: ThoughtStream) => {
    const b = buckets.get(s.agentName)
    return (b ? new Date(b.newestTs).getTime() : 0) || 0
  }
  streams.sort((a, z) => {
    const ra = a.state === 'failed' ? 0 : 1
    const rz = z.state === 'failed' ? 0 : 1
    if (ra !== rz) return ra - rz
    return recency(z) - recency(a)
  })
  return streams
}

/** Convenience: the single stream the Room displays, or null when quiet. */
export function primaryThoughtStream(
  timeline: MissionEvent[],
  nowMs: number = Date.now(),
): ThoughtStream | null {
  return deriveThoughtStreams(timeline, nowMs)[0] ?? null
}
