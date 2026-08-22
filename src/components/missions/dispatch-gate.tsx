'use client'

// "This host cannot dispatch" — said out loud, before the press.
//
// The dispatch button used to be enabled on mission status alone, which is a
// fact about the mission and not about the machine serving the page. Pressing
// it on the Vercel deployment produced a 501 that was shown once, in React
// state, and lost on the next reload — leaving a mission at `running` with a
// full graph of pending tasks and no recorded reason it had never moved.
//
// `import type` is deliberate and load-bearing: the capability module reaches
// the Scheduler and therefore node-pty, and a value import here would drag
// that into the client bundle. Type imports are erased at compile time.

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Copy, Check, RefreshCw, Server } from 'lucide-react'

import { WORKSPACE_INSET_CLASS } from '@/components/workspace/workspace-shell'
import type { DispatchCapability } from '@/lib/missions/dispatch-capability'

export type { DispatchCapability }

/** Read the host's capability. Null while loading or if the probe itself failed. */
export function useDispatchCapability(): {
  capability: DispatchCapability | null
  probeError: string | null
  reload: () => void
} {
  const [capability, setCapability] = useState<DispatchCapability | null>(null)
  const [probeError, setProbeError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      try {
        const res = await fetch('/api/missions/dispatch-capability', { cache: 'no-store' })
        const data = await res.json()
        if (cancelled) return
        if (!res.ok) {
          // A probe that could not answer is not the same as "cannot dispatch",
          // and showing it as a blocker would hide a working host behind a
          // broken query.
          setProbeError(data.error ?? 'Could not read this host’s dispatch capability.')
          setCapability(null)
          return
        }
        setProbeError(null)
        setCapability(data as DispatchCapability)
      } catch {
        if (!cancelled) setProbeError('Could not reach the dispatch-capability probe.')
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [nonce])

  return { capability, probeError, reload: useCallback(() => setNonce((n) => n + 1), []) }
}

function relative(iso: string | null): string {
  if (!iso) return 'never'
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  if (Number.isNaN(days)) return 'unknown'
  if (days <= 0) return 'today'
  return `${days}d ago`
}

/**
 * The blocked state: what is wrong, what to do, and which host to do it on.
 *
 * The host list comes from the detection ledger — the only evidence of a
 * dispatch-capable host that exists today. It has no liveness signal, so every
 * row is labelled with when it was last SEEN rather than presented as online.
 * Claiming a host is available when nothing has checked would be the same
 * class of lie this component exists to remove.
 */
export function DispatchGate({
  capability,
  probeError,
  missionId,
  onRetry,
}: {
  capability: DispatchCapability | null
  probeError: string | null
  missionId: string | null
  onRetry: () => void
}) {
  const [copied, setCopied] = useState(false)

  const copyHandoff = useCallback(async () => {
    if (!missionId) return
    const link = `${window.location.origin}${window.location.pathname}?mission=${missionId}`
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      /* clipboard is a convenience; the id is on screen either way */
    }
  }, [missionId])

  if (probeError) {
    return (
      <div className="mb-4 flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 font-mono text-xs leading-5 text-warning shadow-sm ring-1 ring-warning/20">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
        <span className="flex-1">
          {probeError} Dispatch may still work — this is the probe failing, not the host.
        </span>
        <button onClick={onRetry} className="inline-flex flex-shrink-0 items-center gap-1 rounded px-1.5 py-0.5 ring-1 ring-warning/25 hover:bg-warning/10">
          <RefreshCw className="h-3 w-3" /> retry
        </button>
      </div>
    )
  }

  if (!capability || capability.canDispatch) return null

  const { blocker, host, knownHosts } = capability
  const elsewhere = knownHosts.filter((h) => !h.isCurrent)

  return (
    <div className="mb-4 rounded-lg bg-destructive/10 px-3 py-2.5 shadow-sm ring-1 ring-destructive/20">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-destructive" />
        <div className="flex-1">
          <p className="font-mono text-xs leading-5 text-destructive">
            This host (<span className="font-semibold">{host}</span>) cannot dispatch.
          </p>
          <p className="mt-0.5 font-mono text-[11px] leading-5 text-destructive/85">{blocker?.message}</p>

          {blocker?.remedy?.length ? (
            <ul className="mt-2 flex flex-col gap-1">
              {blocker.remedy.map((step) => (
                <li key={step} className="font-mono text-[10px] leading-4 text-foreground/75">
                  → {step}
                </li>
              ))}
            </ul>
          ) : null}

          {/* The choice Henry actually has today. Dispatching remotely needs a
              host registry that does not exist yet, so the honest offer is a
              handoff: the plan is already saved, and any capable host can pick
              the same mission up by id. */}
          {elsewhere.length > 0 && (
            <div className="mt-2.5">
              <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                dispatch from which host?
              </p>
              <div className="mt-1.5 flex flex-col gap-1.5">
                {elsewhere.map((h) => (
                  <div key={h.host} className={`${WORKSPACE_INSET_CLASS} flex items-center justify-between gap-3 px-2.5 py-1.5`}>
                    <div className="flex items-center gap-2">
                      <Server className="h-3 w-3 flex-shrink-0 text-muted-foreground" />
                      <span className="font-mono text-[11px] leading-4 text-foreground/90">{h.host}</span>
                      <span className="font-mono text-[10px] leading-4 text-muted-foreground">
                        {h.builders.length} builder{h.builders.length === 1 ? '' : 's'} · last seen {relative(h.lastDetectedAt)}
                      </span>
                    </div>
                    {missionId && (
                      <button
                        onClick={copyHandoff}
                        title="Copy a link that opens this exact mission. Open it on that host and press dispatch."
                        className="inline-flex flex-shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] leading-4 text-primary ring-1 ring-primary/25 transition-colors hover:bg-primary/10"
                      >
                        {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copied ? 'copied' : 'copy handoff link'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <p className="mt-1.5 font-mono text-[10px] leading-4 text-muted-foreground/80">
                Last seen is from CLI detection, not a heartbeat — nothing here confirms a host is reachable right now.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
