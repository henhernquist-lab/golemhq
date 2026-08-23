export const maxDuration = 10
export const dynamic = 'force-dynamic'

export async function GET() {
  return Response.json({ uptimeSeconds: Math.floor(process.uptime()) }, { status: 200 })
}
