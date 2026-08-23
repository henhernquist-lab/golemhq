'use client'

// Per-agent standing-instructions editor.
//
// This text is not decorative: src/lib/missions/adapter.ts reads it at dispatch
// (getAgentInstructions) and prepends it verbatim under "Standing instructions
// (apply these to everything you do in this task):" ahead of the task prompt.
// So a save here changes what the agent is told on its NEXT run.
//
// History is append-only and records the text each save REPLACED. The table
// ships as a migration Henry applies; until then saving still works and the
// history list is simply empty — the save response says which case it is
// rather than implying versions are being kept.

import { useCallback, useEffect, useState } from 'react'
import { Loader2, History, Save, RotateCcw, AlertTriangle } from 'lucide-react'

import { WORKSPACE_CARD_CLASS, WORKSPACE_INSET_CLASS } from '@/components/workspace/workspace-shell'

interface Version {
  id: string
  instructions: string | null
  createdAt: string
}

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}

/**
 * Multi-provider front-ends resolve their own system prompt host-side, so text
 * saved here is prepended to the task but is not necessarily the whole story.
 * Same honesty as the Batch 9.5 model selector.
 */
function isMultiProvider(cli: string | null): boolean {
  return /^(opencode|hermes|crush)\b/.test((cli ?? '').trim())
}

export function PromptEditor({
  agent,
  onClose,
}: {
  agent: { id: string; name: string; cliCommand: string | null }
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [loaded, setLoaded] = useState<string | null>(null)
  const [history, setHistory] = useState<Version[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/missions/agents/${agent.id}/instructions`, { cache: 'no-store' })
      if (!res.ok) { setError('Could not load instructions.'); return }
      const data = await res.json()
      setText(data.instructions ?? '')
      setLoaded(data.instructions ?? '')
      setHistory(data.history ?? [])
      setError(null)
    } catch {
      setError('Network error loading instructions.')
    } finally {
      setLoading(false)
    }
  }, [agent.id])

  useEffect(() => { load() }, [load])

  const save = useCallback(async () => {
    setSaving(true); setError(null); setNote(null)
    try {
      const next = text.trim()
      const res = await fetch(`/api/missions/agents/${agent.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instructions: next.length > 0 ? next : null }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error ?? 'Save failed.'); return }
      setNote(
        data.historyKept === false
          ? 'Saved. Version history is not being kept yet — apply supabase/migrations/20260818120000_agent_instruction_history.sql.'
          : 'Saved. Applies to this agent’s next dispatch.',
      )
      await load()
    } catch {
      setError('Network error saving.')
    } finally {
      setSaving(false)
    }
  }, [agent.id, text, load])

  const dirty = loaded !== null && text.trim() !== (loaded ?? '').trim()

  return (
    <div className={`${WORKSPACE_CARD_CLASS} mb-8 p-4`}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="font-mono text-xs leading-5 text-foreground">
          {agent.name}
          <span className="ml-2 text-muted-foreground">· standing instructions</span>
        </p>
        <button onClick={onClose} className="font-mono text-[10px] leading-4 text-muted-foreground transition-colors hover:text-foreground">
          close
        </button>
      </div>

      <p className="mb-3 font-mono text-[10px] leading-4 text-muted-foreground">
        Prepended to every task this agent runs, ahead of the task prompt.
      </p>

      {isMultiProvider(agent.cliCommand) && (
        <div className="mb-3 flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 font-mono text-[10px] leading-4 text-warning shadow-sm ring-1 ring-warning/20">
          <AlertTriangle className="mt-0.5 h-3 w-3 flex-shrink-0" />
          <span>
            {agent.cliCommand?.split(' ')[0]} is a multi-provider front-end that resolves its own system
            prompt host-side. This text is still prepended to the task, but it may not be the only
            instruction the model receives.
          </span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" /> loading…
        </div>
      ) : (
        <>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={8}
            placeholder="No standing instructions. Anything typed here is sent with every task this agent runs."
            className="w-full resize-y rounded-lg bg-surface-elevated/70 px-3 py-2.5 font-mono text-[11px] leading-5 text-foreground placeholder-muted-foreground/50 shadow-sm ring-1 ring-foreground/5 focus:outline-none focus:ring-primary/30"
          />
          <div className="mt-3 flex items-center justify-between gap-3">
            <p className="font-mono text-[10px] leading-4 text-muted-foreground">
              {dirty ? 'unsaved changes' : 'no changes'}
            </p>
            <button
              onClick={save}
              disabled={saving || !dirty}
              className="inline-flex items-center gap-2 rounded-lg bg-primary/10 px-3 py-1.5 font-mono text-[11px] leading-4 text-primary shadow-sm ring-1 ring-primary/20 transition-colors hover:bg-primary/20 disabled:opacity-40"
            >
              {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />} save
            </button>
          </div>
        </>
      )}

      {note && <p className="mt-3 font-mono text-[10px] leading-4 text-primary/90">{note}</p>}
      {error && <p className="mt-3 font-mono text-[10px] leading-4 text-destructive">{error}</p>}

      <div className="mt-5 border-t border-border/40 pt-3">
        <p className="mb-2 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider leading-4 text-muted-foreground">
          <History className="h-3 w-3" /> previous versions
        </p>
        {history.length === 0 ? (
          <p className="font-mono text-[10px] leading-4 text-muted-foreground/60">
            none recorded — either nothing has been edited, or the history migration is not applied yet.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {history.map((v) => (
              <div key={v.id} className={`${WORKSPACE_INSET_CLASS} px-3 py-2`}>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="font-mono text-[9px] uppercase tracking-wide text-muted-foreground">
                    replaced {when(v.createdAt)}
                  </span>
                  <button
                    onClick={() => setText(v.instructions ?? '')}
                    title="Load this version into the editor — review, then save to restore it"
                    className="inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-wide text-muted-foreground transition-colors hover:text-primary"
                  >
                    <RotateCcw className="h-2.5 w-2.5" /> restore
                  </button>
                </div>
                <pre className="whitespace-pre-wrap font-mono text-[10px] leading-4 text-muted-foreground">
                  {v.instructions ?? '(was empty)'}
                </pre>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
