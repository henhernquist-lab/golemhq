/**
 * GET /api/missions/agents/[id]/instructions — current standing instructions
 * plus their version history.
 *
 * Separate from /api/agency because the roster only needs the current text and
 * this is opened for one agent at a time; loading every agent's history to
 * render one editor is the same mistake /api/missions/[id] avoids for tasks.
 *
 * Owner-gated: standing instructions are prepended verbatim to every task the
 * agent runs (src/lib/missions/adapter.ts), so reading them is reading what
 * the builder is being told to do.
 */

import { requireHenryOwner } from '@/lib/auth-owner'
import { getAgentById, getAgentInstructions } from '@/lib/missions/store'
import { listInstructionHistory } from '@/lib/missions/instruction-history'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

interface RouteCtx {
  params: Promise<{ id: string }>
}

export async function GET(_req: Request, ctx: RouteCtx) {
  const { response } = await requireHenryOwner()
  if (response) return response

  const { id } = await ctx.params
  const agent = await getAgentById(id)
  if (!agent) return Response.json({ error: 'Agent not found' }, { status: 404 })

  const [instructions, history] = await Promise.all([
    getAgentInstructions(id),
    // Empty when the migration has not been applied — indistinguishable from
    // "no edits yet" on purpose; the editor reports the difference from the
    // save path's historyKept flag instead.
    listInstructionHistory(id),
  ])

  return Response.json({
    agent: { id: agent.id, name: agent.name, layer: agent.layer, cliCommand: agent.cliCommand },
    instructions,
    history,
  })
}
