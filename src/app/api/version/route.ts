// Read from the manifest so the value can never drift from the published one.
// The import is relative, so it is inlined at build time rather than read from
// a filesystem the serverless runtime does not have.
import { version } from '../../../../package.json'

export const maxDuration = 10

export async function GET() {
  return Response.json({ version }, { status: 200 })
}
