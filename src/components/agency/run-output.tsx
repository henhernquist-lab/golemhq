'use client'

// What an agent actually did on its runs — real captured stdout.
//
// ─── What this is NOT ─────────────────────────────────────────────────
// It is not a live per-token stream, because the pipeline does not produce
// one. src/lib/missions/adapter.ts runs the builder CLI to completion and
// captures stdout once, then recordResult writes it to task_results. There is
// no intermediate output persisted anywhere while a task is mid-flight, so a
// "streaming" view would be an animation over data that does not exist. The
// panel therefore shows a run's output once the run has produced it, refreshed
// by the Agency's existing poll — no second connection is opened.
//
// Structured tool calls are surfaced where the CLI actually emits them:
// parseStructuredStream is the same parser the agent-chat path uses, and it
// only produces calls for stream-json output. Mission dispatch invokes
// `claude … -p` without that flag, so in practice this renders the real text
// tail — which is the honest thing to show rather than inventing structure.

import { useMemo } from 'react'
import { Terminal, CheckCircle2, XCircle } from 'lucide-react'

import { WORKSPACE_CARD_CLASS, WORKSPACE_INSET_CLASS } from '@/components/workspace/workspace-shell'
import { parseStructuredStream } from '@/lib/missions/tool-stream'

export interface RunResult {
  id: string
  taskId: string
  agentId: string | null
  output: string
  success: boolean
  error: string | null
  durationMs: number | null
  createdAt: string
}

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
}

function RunBlock({ run, title }: { run: RunResult; title: string }) {
  // Parsing is cheap and only over this run's own text.
  const parsed = useMemo(() => parseStructuredStream(run.output ?? ''), [run.output])
  const calls = parsed.toolCalls ?? []

  return (
    <div className={`${WORKSPACE_INSET_CLASS} px-3 py-2.5`}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 truncate font-mono text-[10px] leading-4 text-foreground/90">
          {run.success ? (
            <CheckCircle2 className="h-3 w-3 flex-shrink-0 text-primary" />
          ) : (
            <XCircle className="h-3 w-3 flex-shrink-0 text-red-400" />
          )}
          {title}
        </span>
        <span className="flex-shrink-0 font-mono text-[9px] leading-4 text-muted-foreground/70">
          {when(run.createdAt)}
          {run.durationMs !== null && ` · ${(run.durationMs / 1000).toFixed(1)}s`}
        </span>
      </div>

      {calls.length > 0 ? (
        <div className="flex flex-col gap-1">
          {calls.map((c, i) => (
            <div key={i} className="font-mono text-[10px] leading-4">
              <span className="text-primary/80">{c.name}</span>
              <span className="ml-1.5 text-muted-foreground">{c.summary}</span>
              {c.result && <div className="truncate pl-3 text-muted-foreground/60">→ {c.result}</div>}
            </div>
          ))}
        </div>
      ) : run.output ? (
        <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap font-mono text-[10px] leading-4 text-muted-foreground">
          {run.output}
        </pre>
      ) : (
        <p className="font-mono text-[10px] leading-4 text-muted-foreground/60">
          this run captured no stdout
        </p>
      )}

      {run.error && (
        <p className="mt-1.5 font-mono text-[10px] leading-4 text-red-400">{run.error}</p>
      )}
    </div>
  )
}

export function RunOutput({
  agentName,
  runs,
  taskTitles,
}: {
  agentName: string
  runs: RunResult[]
  taskTitles: Map<string, string>
}) {
  return (
    <div className={`${WORKSPACE_CARD_CLASS} p-4`}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 className="flex items-center gap-2 font-mono text-xs uppercase tracking-wide leading-5 text-foreground">
          <Terminal className="h-3.5 w-3.5 text-primary" /> {agentName} · run output
        </h3>
        <span className="font-mono text-[10px] leading-4 text-muted-foreground">{runs.length} runs</span>
      </div>

      {runs.length === 0 ? (
        <p className="font-mono text-[10px] leading-4 text-muted-foreground/60">
          no recorded runs for this agent — nothing has dispatched to it yet.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {runs.map((r) => (
            <RunBlock key={r.id} run={r} title={taskTitles.get(r.taskId) ?? r.taskId.slice(0, 8)} />
          ))}
        </div>
      )}

      <p className="mt-3 font-mono text-[9px] leading-4 text-muted-foreground/70">
        Output is captured once when a run finishes (adapter.ts runs the CLI to completion) — the
        pipeline persists no mid-run stream, so this is not a live per-token feed.
      </p>
    </div>
  )
}
