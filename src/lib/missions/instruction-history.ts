// Append-only history of an agent's standing instructions.
//
// agents.instructions holds only the current text, and it is prepended to
// every task that agent dispatches (adapter.ts). Editing it therefore changes
// every future run with no record of what it used to say. This module keeps
// the previous versions so a change can be reviewed and put back.
//
// Every function here tolerates the table not existing. The migration
// (20260818120000_agent_instruction_history.sql) is written but applied by
// Henry, so until then the editor must still save — it just has no history to
// show. A missing relation is "no history", never an error the UI surfaces.

import { supabase } from '@/lib/supabase'
import { isTableMissing } from '@/lib/usage/log'

export interface InstructionVersion {
  id: string
  agentId: string
  /** The text this save REPLACED. Null when instructions were first set. */
  instructions: string | null
  createdAt: string
}

interface Row {
  id: string
  agent_id: string
  instructions: string | null
  created_at: string
}

/** Newest first. Empty when the table is absent — the caller cannot tell, deliberately. */
export async function listInstructionHistory(agentId: string, limit = 25): Promise<InstructionVersion[]> {
  const { data, error } = await supabase
    .from('agent_instruction_history')
    .select('id, agent_id, instructions, created_at')
    .eq('agent_id', agentId)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) {
    if (!isTableMissing(error)) console.error('[instruction-history] read failed:', error.message)
    return []
  }
  return (data ?? []).map((r: Row) => ({
    id: r.id,
    agentId: r.agent_id,
    instructions: r.instructions,
    createdAt: r.created_at,
  }))
}

/**
 * Record the text being replaced. Best effort by design: losing a history row
 * must never fail the save the user actually asked for, and the live value in
 * agents.instructions is the thing that matters.
 *
 * Returns whether it was stored, so a caller can tell the user history is not
 * being kept yet rather than implying it is.
 */
export async function recordInstructionVersion(
  agentId: string,
  replaced: string | null,
  savedBy: string | null,
): Promise<boolean> {
  const { error } = await supabase
    .from('agent_instruction_history')
    .insert({ agent_id: agentId, instructions: replaced, saved_by: savedBy })

  if (error) {
    if (!isTableMissing(error)) console.error('[instruction-history] write failed:', error.message)
    return false
  }
  return true
}
