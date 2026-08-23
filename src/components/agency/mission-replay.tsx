'use client'

// Replay a finished mission from its own event log.
//
// mission_events is append-only and every row carries a Postgres timestamp, so
// a mission's history is already a complete recording — it had just never been
// played back. This scrubs through it and shows what the roster looked like at
// each instant.
//
// The state shown at time T is NOT a second implementation: it is Batch 10's
// deriveAgentActivity, given the events up to T instead of all of them. That is
// the whole trick, and it is why replay cannot drift from the live view.
//
// Play advances using the REAL gaps between events, divided by the speed
// multiplier — it does not interpolate frames that never happened. Long gaps
// are capped so a mission with a three-minute builder run does not look frozen;
// the cap is a display concession and the timestamps shown are always real.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Play, Pause, SkipBack, Clapperboard, Loader2 } from 'lucide-react'

import { WORKSPACE_CARD_CLASS, WORKSPACE_INSET_CLASS } from '@/components/workspace/workspace-shell'
import { StatusBadge, type BadgeTone } from '@/components/workspace/status-badge'
import { deriveAgentActivity, type AgentLiveState } from '@/lib/missions/agent-live-state'
import type { Agent, MissionEvent } from '@/lib/missions/types'

const SPEEDS = [1, 2, 5, 20] as const
/** No real gap is played longer than this; see the header note. */
const MAX_GAP_MS = 2500

const STATE_TONE: Record<AgentLiveState, BadgeTone> = {
  running: 'primary',
  validating: 'warning',
  failed: 'danger',
  idle: 'neutral',
}

interface MissionOption {
  id: string
  goal: string
  status: string
  createdAt: string
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function MissionReplay({ agents }: { agents: Agent[] }) {
  const [missions, setMissions] = useState<MissionOption[]>([])
  const [missionId, setMissionId] = useState<string>('')
  const [events, setEvents] = useState<MissionEvent[]>([])
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(5)
  const [loading, setLoading] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // On-demand, not polled: a replay is a thing you open, and the live view
  // already owns the shared poll.
  useEffect(() => {
    fetch('/api/missions', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { missions: [] }))
      .then((d) => setMissions(d.missions ?? []))
      .catch(() => setMissions([]))
  }, [])

  const loadMission = useCallback(async (id: string) => {
    setMissionId(id); setPlaying(false); setIndex(0); setEvents([])
    if (!id) return
    setLoading(true)
    try {
      const res = await fetch(`/api/missions/${id}`, { cache: 'no-store' })
      if (!res.ok) return
      const data = await res.json()
      const evs: MissionEvent[] = data.events ?? []
      setEvents(evs)
      setIndex(evs.length > 0 ? evs.length - 1 : 0)
    } finally {
      setLoading(false)
    }
  }, [])

  // Advance on the real inter-event gap, compressed by `speed`.
  useEffect(() => {
    if (!playing || events.length === 0) return
    if (index >= events.length - 1) { setPlaying(false); return }
    const here = Date.parse(events[index].ts)
    const next = Date.parse(events[index + 1].ts)
    const gap = Number.isFinite(here) && Number.isFinite(next) ? Math.max(0, next - here) : 0
    const delay = Math.min(gap, MAX_GAP_MS) / speed
    timer.current = setTimeout(() => setIndex((i) => i + 1), delay)
    return () => { if (timer.current) clearTimeout(timer.current) }
  }, [playing, index, events, speed])

  const upTo = useMemo(() => events.slice(0, index + 1), [events, index])

  // The reuse: same derivation as the live view, fed a prefix of the stream.
  const rosterAt = useMemo(
    () => agents.map((a) => ({ agent: a, live: deriveAgentActivity(a.name, upTo) })),
    [agents, upTo],
  )

  const current = events[index] ?? null
  const active = rosterAt.filter((r) => r.live.events.length > 0)
  const elapsed =
    events.length > 0 && current
      ? Math.max(0, Date.parse(current.ts) - Date.parse(events[0].ts))
      : 0

  return (
    <div className={`${WORKSPACE_CARD_CLASS} p-4`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-mono text-sm uppercase tracking-wide leading-6 text-foreground">
          <Clapperboard className="h-4 w-4 text-primary" /> replay
        </h2>
        <select
          value={missionId}
          onChange={(e) => loadMission(e.target.value)}
          className="max-w-[26rem] flex-1 rounded-lg border border-border/50 bg-surface-base px-2 py-1.5 font-mono text-[10px] leading-4 text-foreground shadow-sm outline-none focus:border-primary/40"
        >
          <option value="">pick a mission…</option>
          {missions.map((m) => (
            <option key={m.id} value={m.id}>
              [{m.status}] {m.goal.slice(0, 60)}
            </option>
          ))}
        </select>
      </div>

      {loading && (
        <p className="flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" /> loading events…
        </p>
      )}

      {!loading && missionId && events.length === 0 && (
        <p className="font-mono text-[10px] leading-4 text-muted-foreground/60">
          this mission recorded no events — there is nothing to replay.
        </p>
      )}

      {events.length > 0 && (
        <>
          <div className="mb-3 flex items-center gap-2">
            <button
              onClick={() => { setIndex(0); setPlaying(false) }}
              title="back to the start"
              className="rounded-lg bg-surface-elevated/70 p-1.5 text-muted-foreground shadow-sm transition-colors hover:text-foreground"
            >
              <SkipBack className="h-3 w-3" />
            </button>
            <button
              onClick={() => setPlaying((p) => !p)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary/10 px-3 py-1.5 font-mono text-[11px] leading-4 text-primary shadow-sm ring-1 ring-primary/20 transition-colors hover:bg-primary/20"
            >
              {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {playing ? 'pause' : 'play'}
            </button>
            <div className="flex items-center gap-1">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  onClick={() => setSpeed(s)}
                  className={`rounded-lg px-2 py-1 font-mono text-[10px] leading-4 transition-colors ${
                    speed === s ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {s}×
                </button>
              ))}
            </div>
            <span className="ml-auto font-mono text-[10px] leading-4 tabular-nums text-muted-foreground">
              {index + 1}/{events.length} · +{(elapsed / 1000).toFixed(1)}s
            </span>
          </div>

          <input
            type="range"
            min={0}
            max={events.length - 1}
            value={index}
            onChange={(e) => { setPlaying(false); setIndex(Number(e.target.value)) }}
            aria-label="scrub mission timeline"
            className="mb-3 w-full accent-primary"
          />

          {current && (
            <div className={`${WORKSPACE_INSET_CLASS} mb-3 px-3 py-2`}>
              <div className="flex items-baseline gap-2 font-mono text-[10px] leading-4">
                <span className="flex-shrink-0 text-muted-foreground/60">{clock(current.ts)}</span>
                <span className="flex-shrink-0 text-primary/80">{current.type}</span>
                <span className="truncate text-muted-foreground">
                  {JSON.stringify(current.payload).slice(0, 140)}
                </span>
              </div>
            </div>
          )}

          <p className="mb-2 font-mono text-[10px] uppercase tracking-wider leading-4 text-muted-foreground">
            roster at this instant
          </p>
          {active.length === 0 ? (
            <p className="font-mono text-[10px] leading-4 text-muted-foreground/60">
              no agent had acted yet at this point.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {active.map(({ agent, live }) => (
                <div key={agent.id} className={`${WORKSPACE_INSET_CLASS} flex items-center gap-2 px-2.5 py-1.5`}>
                  <span className="font-mono text-[10px] leading-4 text-foreground">{agent.name}</span>
                  <StatusBadge tone={STATE_TONE[live.state]} size="sm" label={live.state} />
                </div>
              ))}
            </div>
          )}

          <p className="mt-3 font-mono text-[9px] leading-4 text-muted-foreground/70">
            Timestamps are the real ones the pipeline recorded. Play compresses the true gaps between
            events by the speed multiplier and caps any single gap at {(MAX_GAP_MS / 1000).toFixed(1)}s;
            no intermediate frames are invented.
          </p>
        </>
      )}
    </div>
  )
}
