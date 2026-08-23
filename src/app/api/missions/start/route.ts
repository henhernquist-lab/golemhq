/**
 * POST /api/missions/start — the mission ignition.
 *
 * Batches 1-7 built Planner → Scheduler → Coordinator → Builders → Validators
 * → Approval and proved each one, but nothing in the app ever called them:
 * `planMission` and `scheduleTasks` had zero callers outside
 * scripts/verify-*.mjs. The pipeline had no front door. This is it.
 *
 * Deliberately only plans. Planning is one bounded model call (~10-15s, inside
 * maxDuration) and produces the task graph Henry reviews. Dispatch is a
 * separate call because it runs real CLIs against a real checkout for minutes
 * — putting it here would guarantee a timeout and leave a half-run mission
 * with no record of why.
 *
 * Owner-gated: this spends real money (planner tokens) and the mission it
 * creates goes on to execute real code. Not a read.
 */

import { requireHenryOwner } from '@/lib/auth-owner'
import { resolveResourceUserId } from '@/lib/resource-user'
import { readRequestJson } from '@/lib/request-json'
import { createMission, listTasks, MissionStoreError } from '@/lib/missions/store'
import { planMission, PlannerError, BudgetExceededError } from '@/lib/missions/planner'
import { listModels, DEFAULT_MODEL_ID } from '@/lib/nim'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST(req: Request) {
  const { response, session } = await requireHenryOwner()
  if (response) return response

  const body = await readRequestJson(req)
  const { goal, repo, modelId } = body as { goal?: string; repo?: string; modelId?: string }

  if (typeof goal !== 'string' || goal.trim().length < 8) {
    return Response.json(
      { error: 'Describe what you want built — at least a sentence.' },
      { status: 400 },
    )
  }

  // The checkout the Planner reads for grounding. On Vercel there is no repo
  // on disk, so planning runs unground rather than failing — gatherRepoContext
  // already tolerates that and records a warning event.
  const cwd = process.env.GOLEM_REPO_ROOT?.trim() || process.cwd()
  const targetRepo = repo?.trim() || 'golemhq/enry.agent'

  // Validated against listModels(), not MODEL_LIST: listModels drops entries
  // whose provider has retired them, so an id that only resolves to a 410 is
  // refused here rather than after the mission row exists and the spend has
  // started. planMission has always accepted a modelId — nothing exposed it,
  // so the only way to plan with anything but the default was a script.
  const requestedModel = typeof modelId === 'string' ? modelId.trim() : ''
  if (requestedModel && !listModels().some((m) => m.id === requestedModel)) {
    const available = listModels().map((m) => m.id)
    return Response.json(
      {
        error: `Unknown or retired model "${requestedModel}". Available: ${available.join(', ')}`,
        kind: 'model',
        available,
      },
      { status: 400 },
    )
  }
  const planModelId = requestedModel || DEFAULT_MODEL_ID

  // missions.created_by is a uuid referencing profiles(id); the session
  // carries profiles.google_id, which is not the same thing and is rejected by
  // Postgres as malformed uuid input.
  const createdBy = await resolveResourceUserId(session?.user?.id ?? null)

  let missionId: string | null = null
  try {
    const mission = await createMission(targetRepo, goal.trim(), createdBy)
    missionId = mission.id

    const planned = await planMission(mission.id, { cwd, modelId: planModelId })
    const tasks = await listTasks(mission.id)

    return Response.json({
      mission: { ...mission, status: 'running' },
      tasks,
      usage: planned.usage,
      // Echoed so the caller can tell an honoured override from a silent
      // fallback to the default — the planner.usage event records it too.
      modelId: planned.modelId,
    })
  } catch (err) {
    // Every failure mode here is one a human needs the reason for: an active
    // mission already holds this repo, the spend cap is breached, or the model
    // would not produce a valid graph. A bare 500 loses all three.
    if (err instanceof BudgetExceededError) {
      return Response.json(
        { error: err.message, kind: 'budget', missionId, verdict: err.verdict },
        { status: 429 },
      )
    }
    if (err instanceof MissionStoreError) {
      return Response.json({ error: err.message, kind: 'store', missionId }, { status: 409 })
    }
    if (err instanceof PlannerError) {
      return Response.json({ error: err.message, kind: 'planner', missionId }, { status: 502 })
    }
    return Response.json(
      { error: err instanceof Error ? err.message : 'failed to start mission', missionId },
      { status: 500 },
    )
  }
}
