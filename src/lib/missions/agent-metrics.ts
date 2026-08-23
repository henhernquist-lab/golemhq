// Real performance per agent, derived from the tasks table and the event
// stream. Nothing here is estimated: every number traces to a row.
//
// ─── What is real, and what deliberately is not ───────────────────────
// success rate   tasks.status, filtered to tasks whose assigned_agent is this
//                agent. `complete` counts as success; `failed` and `cancelled`
//                as failure. Tasks still pending/running/validating are not
//                yet outcomes and are excluded from the ratio (but counted in
//                `handled`), because scoring an unfinished task as a loss
//                would make a busy agent look worse than an idle one.
// wall clock     tasks.started_at → tasks.completed_at. Both are real columns
//                written by the scheduler, so this needs no event replay.
// cost per task  NOT AVAILABLE. usage_log has no agent, task or mission
//                column (verified against the live schema), and the only
//                cost-bearing event, planner.usage, is emitted by the Planner
//                for the mission as a whole — it is not attributable to the
//                builder that ran a task. Rather than divide a mission's cost
//                by its task count and present the result as a measurement,
//                this is reported as unavailable. See COST_UNAVAILABLE_REASON.
//
// An agent with no finished tasks reports nulls, which the UI renders as "—".
// Zeros would read as "measured zero" rather than "never measured".

import type { Agent, Task } from './types'

export const COST_UNAVAILABLE_REASON =
  'usage_log records no agent, task or mission id, and planner.usage is mission-level — ' +
  'there is no row that attributes spend to the agent that ran a task.'

export interface AgentMetrics {
  agentId: string
  name: string
  /** Every task ever assigned to this agent, finished or not. */
  handled: number
  completed: number
  failed: number
  /** null when nothing has finished — not 0. */
  successRate: number | null
  /** Mean ms from started_at to completed_at over timed, completed tasks. */
  avgDurationMs: number | null
  timedRuns: number
  lastRunAt: string | null
}

export type MetricKey = 'handled' | 'successRate' | 'avgDurationMs' | 'lastRunAt'

const FAILURE: ReadonlySet<string> = new Set(['failed', 'cancelled'])

export function computeAgentMetrics(agents: Agent[], tasks: Task[]): AgentMetrics[] {
  // One pass over tasks, bucketed by agent — not one scan per agent.
  const byAgent = new Map<string, Task[]>()
  for (const t of tasks) {
    if (!t.assignedAgent) continue
    const list = byAgent.get(t.assignedAgent)
    if (list) list.push(t)
    else byAgent.set(t.assignedAgent, [t])
  }

  return agents.map((agent) => {
    const mine = byAgent.get(agent.id) ?? []
    const completed = mine.filter((t) => t.status === 'complete').length
    const failed = mine.filter((t) => FAILURE.has(t.status)).length
    const decided = completed + failed

    let totalMs = 0
    let timedRuns = 0
    let lastRunAt: string | null = null
    for (const t of mine) {
      const started = t.startedAt ? Date.parse(t.startedAt) : NaN
      const finished = t.completedAt ? Date.parse(t.completedAt) : NaN
      if (Number.isFinite(started) && Number.isFinite(finished) && finished >= started) {
        totalMs += finished - started
        timedRuns += 1
      }
      const stamp = t.completedAt ?? t.startedAt
      if (stamp && (!lastRunAt || stamp > lastRunAt)) lastRunAt = stamp
    }

    return {
      agentId: agent.id,
      name: agent.name,
      handled: mine.length,
      completed,
      failed,
      successRate: decided > 0 ? completed / decided : null,
      avgDurationMs: timedRuns > 0 ? Math.round(totalMs / timedRuns) : null,
      timedRuns,
      lastRunAt,
    }
  })
}

/** Nulls always sort last, whichever direction — "never run" is not a score. */
export function sortMetrics(rows: AgentMetrics[], key: MetricKey, desc = true): AgentMetrics[] {
  return [...rows].sort((a, b) => {
    const av = a[key]
    const bv = b[key]
    if (av === null && bv === null) return a.name.localeCompare(b.name)
    if (av === null) return 1
    if (bv === null) return -1
    if (av === bv) return a.name.localeCompare(b.name)
    const cmp = typeof av === 'string' ? String(av).localeCompare(String(bv)) : Number(av) - Number(bv)
    return desc ? -cmp : cmp
  })
}
