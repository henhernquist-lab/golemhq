import { test, expect } from 'playwright/test'

/**
 * /api/uptime is unauthenticated and has no middleware in front of it, so this
 * runs against the live route with no E2E credential gate.
 */
test.describe('GET /api/uptime', () => {
  test('returns 200 with a numeric uptimeSeconds', async ({ request }) => {
    const res = await request.get('/api/uptime')
    expect(res.status()).toBe(200)

    const body = await res.json()
    expect(typeof body.uptimeSeconds).toBe('number')
  })
})
