// use-thought-stream — the Room's read hook for live agent thought streams.
//
// Subscribes to WorkspaceState (which already polls /api/agency), derives
// the primary ThoughtStream from the raw mission_events window, and keeps
// the elapsed-time label honest during long QUIET runs: mission events can
// go many minutes without a row while a builder grinds, so without this
// slow re-tick the "running · 3:41" header would freeze mid-run and read
// as broken. The tick lives here so both rendering surfaces share one
// clock and neither re-renders anything when no stream is live.

'use client'

import { useEffect, useMemo, useState } from 'react'
import { useWorkspaceSnapshot } from '../../lib/workspace-state'
import { primaryThoughtStream, type ThoughtStream } from './thought-stream'

/** How often the elapsed label refreshes while a stream is visible. */
const ELAPSED_TICK_MS = 30_000

export function useThoughtStream(): ThoughtStream | null {
  const snap = useWorkspaceSnapshot()
  // Recomputed only when the store publishes a changed snapshot; the
  // derivation itself is pure (same timeline in, same stream out).
  const stream = useMemo(
    () => primaryThoughtStream(snap.timeline),
    [snap.timeline],
  )

  const [, setTick] = useState(0)
  useEffect(() => {
    if (!stream || stream.state === 'failed') return
    const id = setInterval(() => setTick((n) => n + 1), ELAPSED_TICK_MS)
    return () => clearInterval(id)
  }, [stream])

  return stream
}
