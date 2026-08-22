/**
 * GET /api/missions/dispatch-capability — can THIS host run builders?
 *
 * The dispatch button used to be enabled whenever a mission was `running`,
 * which is a fact about the mission and says nothing about the machine serving
 * the page. On the Vercel deployment that produced a live-looking button whose
 * only possible outcome was a 501. This lets the surface know before the press
 * instead of after it.
 *
 * Deliberately not cached: the answer changes when a CLI is installed or
 * detection is re-run, and a stale "yes" here is exactly the lie this exists
 * to remove.
 */

import { requireHenryOwner } from '@/lib/auth-owner'
import { dispatchCapability } from '@/lib/missions/dispatch-capability'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const { response } = await requireHenryOwner()
  if (response) return response

  try {
    return Response.json(await dispatchCapability())
  } catch (err) {
    // A probe that cannot answer must not read as "cannot dispatch" — that
    // would hide a working host behind a broken query. Say which it is.
    return Response.json(
      {
        error: err instanceof Error ? err.message : String(err),
        kind: 'capability_probe_failed',
      },
      { status: 500 },
    )
  }
}
