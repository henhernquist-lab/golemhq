/**
 * /api/golem-hq — read model for The Room (Golem HQ 3D workspace).
 *
 * One call, same lens as /api/agency: the roster (real agents) plus the
 * recent mission_events stream, mapped through deriveAgentActivity so the
 * 3D room and the Agency tab show the SAME live per-agent state — no
 * second source of truth, no fabricated activity. Read-only.
 *
 * The per-worker activity is computed server-side from real events so the
 * client never re-derives and never disagrees with the Agency tab.
 */

import { auth } from '@/lib/auth'
import { listMissions, listAgents, listRecentEvents } from '@/lib/missions/store'
import { CHAT_REPO_PREFIX } from '@/lib/missions/agent-chat'
import { AUDIT_REPO } from '@/lib/missions/functional-audit'
import { deriveAgentActivity } from '@/lib/missions/agent-live-state'
import type { MissionEvent } from '@/lib/missions/types'
import { workerActivity, type WorkerState } from '@/components/golem/room/workers'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NON_MISSION_PREFIXES = [CHAT_REPO_PREFIX, AUDIT_REPO]

export async function GET() {
  const session = await auth()
  if (!session?.user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const [missions, agents, events] = await Promise.all([
      listMissions(),
      listAgents(),
      listRecentEvents(150),
    ])

    // Mirror /api/agency exactly: chats and the audit "mission" share the
    // table for storage but read as noise on a live-activity feed, so exclude
    // missions whose repo carries a chat/audit prefix, then keep only events
    // whose missionId survives that filter.
    const realMissionIds = new Set(
      missions
        .filter((m) => !NON_MISSION_PREFIXES.some((p) => m.repo.startsWith(p)))
        .map((m) => m.id),
    )
    const real = events
      .filter((e) => realMissionIds.has(e.missionId))
      .map((e) => ({ ...e, missionId: e.missionId })) as MissionEvent[]

    const workers: WorkerState[] = agents.map((agent) => {
      const activity = deriveAgentActivity(agent.name, real)
      return {
        id: agent.id,
        name: agent.name,
        layer: agent.layer,
        enabled: agent.enabled,
        activity: workerActivity(activity.state, activity.lastEventAt),
        detail: activity.detail,
        lastEventAt: activity.lastEventAt,
        events: activity.events.slice(0, 12).map((e) => ({
          ts: e.ts,
          type: e.type,
          payload: e.payload,
        })),
      }
    })

    return Response.json({ workers })
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'failed to load Golem HQ state' },
      { status: 500 },
    )
  }
}
