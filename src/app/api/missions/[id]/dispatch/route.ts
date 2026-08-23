/**
 * POST /api/missions/[id]/dispatch — hand a planned mission to the Scheduler.
 *
 * Separate from /api/missions/start because this is the part that runs real
 * builder CLIs against a real checkout. One task in the recorded history took
 * just over three minutes; a wave of them takes longer than any serverless
 * request budget. So this starts the run and returns 202 immediately — the
 * mission_events stream is the progress record, which is what the dashboard
 * already reads.
 *
 * Refuses where the host cannot actually run builders, and — this is the part
 * that was missing — RECORDS the refusal as a mission_event before returning.
 * The old version answered 501 and wrote nothing, so the only trace of "this
 * host cannot dispatch" was a string in React state. A reload cleared it and
 * the mission was left at `running` with a full graph of pending tasks and an
 * event feed ending at "planning → running": indistinguishable from a mission
 * that simply had not been dispatched yet. That is the silent-nothing.
 *
 * The refusal condition itself moved to dispatch-capability.ts, which asks the
 * Scheduler's own gate rather than testing process.env.VERCEL — see that file
 * for why the serverless test was the wrong reason for the right refusal.
 */

import { requireHenryOwner } from '@/lib/auth-owner'
import { readRequestJson } from '@/lib/request-json'
import { getMission, listEvents, listTasks, recordEvent, updateMissionStatus } from '@/lib/missions/store'
import { scheduleTasks } from '@/lib/missions/scheduler'
import { dispatchCapability } from '@/lib/missions/dispatch-capability'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

interface RouteCtx {
  params: Promise<{ id: string }>
}

export async function POST(req: Request, ctx: RouteCtx) {
  const { response } = await requireHenryOwner()
  if (response) return response

  const { id } = await ctx.params

  const mission = await getMission(id)
  if (!mission) return Response.json({ error: 'Mission not found' }, { status: 404 })

  if (mission.status !== 'running') {
    return Response.json(
      { error: `Mission is "${mission.status}" — only a planned (running) mission can be dispatched.` },
      { status: 409 },
    )
  }

  // Host capability is checked after the mission's own status, so a stale or
  // finished mission is refused on its own terms and does not leave a
  // "this host cannot dispatch" event that was never really about the host.
  // A blocked dispatch that leaves no event at all is the bug this route was
  // carrying: the 501 lived only in the caller's memory.
  const capability = await dispatchCapability()
  if (!capability.canDispatch) {
    const blocker = capability.blocker
    await recordEvent(id, 'mission.dispatch_blocked', {
      host: capability.host,
      serverless: capability.serverless,
      code: blocker?.code ?? 'unknown',
      reason: blocker?.message ?? 'this host cannot dispatch',
      remedy: blocker?.remedy ?? [],
      knownHosts: capability.knownHosts.map((h) => ({
        host: h.host,
        builders: h.builders,
        lastDetectedAt: h.lastDetectedAt,
      })),
    })
    return Response.json(
      {
        error: blocker?.message ?? 'This host cannot dispatch.',
        kind: blocker?.code ?? 'no_builder_backend',
        capability,
      },
      { status: 501 },
    )
  }
  const body = await readRequestJson(req)
  const { maxTasks, maxConcurrent } = body as { maxTasks?: number; maxConcurrent?: number }
  // Resolved by the capability probe so the path dispatch runs in is the same
  // one the probe reported as verified — two independent resolutions could
  // disagree and the UI would be describing a checkout nothing ran in.
  const cwd = capability.repoRoot ?? process.cwd()

  // Fire and forget. Awaiting would exceed the request budget and the caller
  // would see a timeout while the run kept going — the events are the record.
  void scheduleTasks(id, {
    cwd,
    maxTasks: Math.min(Math.max(1, maxTasks ?? 2), 10),
    maxConcurrent: Math.min(Math.max(1, maxConcurrent ?? 1), 4),
    // The wave this route fires is serial by default, and until Batch 10 that
    // meant the shared checkout: worktrees were allocated on maxConcurrent > 1
    // alone, so preserveWorktree never ran, no `golem/task/<id>` branch was
    // ever written, and the approval gate had nothing to list. The builder's
    // output stayed as uncommitted changes in this checkout — real work, in
    // the one place a later `git checkout` throws away.
    isolate: true,
  }).then(async () => {
    // Nothing in Batches 1-7 ever moves a mission off `running`: the Planner
    // sets it, failures set `failed`, and a mission whose tasks all finished
    // just stayed there forever. That is invisible until there is a front door
    // — createMission refuses a second mission while an active one holds the
    // repo, so without this the entry point jams permanently after the first
    // success. Closed here rather than inside the proven Scheduler.
    //
    // `awaiting_approval`, not `completed`: with isolation the work is sitting
    // on task branches that have not been merged into anything. Calling that
    // completed is the same lie the missing branch used to tell — it reads as
    // landed while main has none of it. `completed` is the approval gate's to
    // set, once the merge actually moves the target.
    try {
      const [tasks, events] = await Promise.all([listTasks(id), listEvents(id, 500)])
      if (tasks.length === 0) return
      // A failed task can never become complete (no auto-retry), so the
      // every(complete) check below would leave the mission 'running' forever,
      // holding the repo with no way out but the blockedBy cancel button on a
      // NEW start attempt. That is the door-jam this closes: the moment a wave
      // settles with any failure, the mission is over — release the repo so
      // Henry can fix and start fresh. The failed task's reason is already in
      // the event stream (scheduler.task_failed).
      const failed = tasks.filter((t) => t.status === 'failed')
      if (failed.length > 0) {
        await updateMissionStatus(id, 'failed', {
          failedTasks: failed.length,
          completedTasks: tasks.filter((t) => t.status === 'complete').length,
          reason: `${failed.length} task(s) failed — the mission cannot complete; start a new mission to retry`,
        })
        return
      }
      if (!tasks.every((t) => t.status === 'complete')) return
      // A task that wrote nothing leaves a clean worktree and no branch, so
      // there is nothing to approve and holding the repo open for a decision
      // that has no subject would jam the door again.
      const preserved = events.some((e) => e.type === 'scheduler.work_preserved')
      await updateMissionStatus(id, preserved ? 'awaiting_approval' : 'completed', {
        completedTasks: tasks.length,
        ...(preserved ? {} : { reason: 'every task finished without writing anything to preserve' }),
      })
    } catch {
      /* best effort — the events remain the record either way */
    }
  }).catch(async (err) => {
    // A throw here happens off-request, so without this the only trace would
    // be a server log nobody can read back.
    //
    // Its own event type, not `scheduler.run`. It used to reuse that one, and
    // the feed renders `scheduler.run` as "run: N dispatched, N failed" from
    // fields a thrown run never sets — so a Scheduler that died before doing
    // anything printed "run: 0 dispatched, 0 failed", which reads as a quiet
    // no-op rather than a crash. The payload carried `dispatchError` the whole
    // time and nothing displayed it.
    await recordEvent(id, 'scheduler.dispatch_failed', {
      error: err instanceof Error ? err.message : String(err),
    }).catch(() => {})
  })

  return Response.json({ ok: true, missionId: id, dispatched: true }, { status: 202 })
}
