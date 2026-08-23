'use client'

// Agent leaderboard — real performance, or an honest dash.
//
// Every column traces to a row: success rate and counts come from tasks.status
// filtered by assigned_agent, wall clock from tasks.started_at →
// tasks.completed_at. Both are columns the Scheduler already writes.
//
// Cost per task is deliberately ABSENT rather than estimated. usage_log has no
// agent, task or mission column, and planner.usage is emitted for the mission
// as a whole, so no row attributes spend to the builder that ran a task.
// Dividing a mission's cost by its task count would look like a measurement
// and would not be one. The note under the table says so on the page, not just
// in this comment.

import { useMemo, useState } from 'react'
import { Trophy, ArrowDown, ArrowUp } from 'lucide-react'

import { WORKSPACE_CARD_CLASS } from '@/components/workspace/workspace-shell'
import {
  computeAgentMetrics,
  sortMetrics,
  COST_UNAVAILABLE_REASON,
  type MetricKey,
} from '@/lib/missions/agent-metrics'
import type { Agent, Task } from '@/lib/missions/types'

const COLUMNS: { key: MetricKey; label: string; align: string }[] = [
  { key: 'successRate', label: 'success', align: 'text-right' },
  { key: 'handled', label: 'tasks', align: 'text-right' },
  { key: 'avgDurationMs', label: 'avg time', align: 'text-right' },
  { key: 'lastRunAt', label: 'last run', align: 'text-right' },
]

function duration(ms: number | null): string {
  if (ms === null) return '—'
  if (ms < 1000) return `${ms}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`
}

function when(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}

export function Leaderboard({ agents, tasks }: { agents: Agent[]; tasks: Task[] }) {
  const [sortKey, setSortKey] = useState<MetricKey>('successRate')
  const [desc, setDesc] = useState(true)

  // One derivation over the shared arrays, re-run only when they change —
  // never per row.
  const rows = useMemo(
    () => sortMetrics(computeAgentMetrics(agents, tasks), sortKey, desc),
    [agents, tasks, sortKey, desc],
  )

  const ranked = rows.filter((r) => r.handled > 0).length

  return (
    <div className={`${WORKSPACE_CARD_CLASS} p-4`}>
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className="flex items-center gap-2 font-mono text-sm uppercase tracking-wide leading-6 text-foreground">
          <Trophy className="h-4 w-4 text-primary" /> leaderboard
        </h2>
        <p className="font-mono text-[10px] leading-4 text-muted-foreground">
          {ranked} of {rows.length} agents have run anything
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] border-collapse">
          <thead>
            <tr className="border-b border-border/40">
              <th className="px-2 py-1.5 text-left font-mono text-[10px] uppercase tracking-wider leading-4 text-muted-foreground">
                agent
              </th>
              {COLUMNS.map((c) => (
                <th key={c.key} className={`px-2 py-1.5 ${c.align}`}>
                  <button
                    onClick={() => {
                      if (sortKey === c.key) setDesc((d) => !d)
                      else { setSortKey(c.key); setDesc(true) }
                    }}
                    className={`inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider leading-4 transition-colors ${
                      sortKey === c.key ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {c.label}
                    {sortKey === c.key && (desc ? <ArrowDown className="h-2.5 w-2.5" /> : <ArrowUp className="h-2.5 w-2.5" />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const never = r.handled === 0
              return (
                <tr key={r.agentId} className="border-b border-border/20 last:border-0">
                  <td className="px-2 py-2 font-mono text-[11px] leading-4 text-foreground">
                    {r.name}
                    {never && (
                      <span className="ml-2 font-mono text-[9px] uppercase tracking-wide text-muted-foreground/60">
                        never run
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-[11px] leading-4 tabular-nums">
                    {r.successRate === null ? (
                      <span className="text-muted-foreground/50">—</span>
                    ) : (
                      <>
                        <span className={r.successRate >= 0.8 ? 'text-primary' : r.successRate >= 0.5 ? 'text-warning' : 'text-red-400'}>
                          {(r.successRate * 100).toFixed(0)}%
                        </span>
                        <span className="ml-1.5 text-muted-foreground/60">{r.completed}✓ {r.failed}✗</span>
                      </>
                    )}
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-[11px] leading-4 tabular-nums text-muted-foreground">
                    {never ? '—' : r.handled}
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-[11px] leading-4 tabular-nums text-muted-foreground">
                    {duration(r.avgDurationMs)}
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-[10px] leading-4 text-muted-foreground">
                    {when(r.lastRunAt)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <p className="mt-3 font-mono text-[9px] leading-4 text-muted-foreground/70">
        no cost column: {COST_UNAVAILABLE_REASON}
      </p>
    </div>
  )
}
