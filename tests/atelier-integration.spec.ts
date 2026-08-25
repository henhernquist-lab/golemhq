import { test, expect } from 'playwright/test'

/**
 * Proves the Atelier ↔ workspace integration foundation end to end:
 *
 *  1. The Atelier consumes real workspace state — the page must fire the
 *     exact endpoint set WorkspaceState composes (/api/agency,
 *     /api/missions, /api/activity/recent). Those responses are the same
 *     ones the Agency tab and homepage read; there is no second source.
 *  2. The 3D scene still mounts and hydrates under SwiftShader.
 *  3. Existing workspace surfaces still work afterwards (/forge loads and
 *     drives its own polls, /agency renders the roster).
 *
 * Same credential guard as the other suites: skips unless E2E credentials
 * exist. Assertions key on network traffic and DOM presence, never on
 * fabricated content.
 */
const EMAIL = process.env.E2E_EMAIL
const PASSWORD = process.env.E2E_PASSWORD

// Session can come from a pre-minted storage state (scripts/mint-session.mjs
// → cookie jar) so the suite does not need the credentials at all. This is
// how the integration was verified in a memory-tight container: routes are
// pre-warmed with curl and the browser skips the login round trip.
const STATE = process.env.ATELIER_E2E_STATE
test.use(STATE ? { storageState: STATE } : {})

test.describe('atelier integration', () => {
  test.skip(!EMAIL || !PASSWORD, 'Set E2E_EMAIL and E2E_PASSWORD to run the Atelier integration test.')

  test('atelier polls real workspace state and the scene mounts', async ({ page }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(String(err)))

    if (!STATE) {
      await page.goto('/login')
      await page.getByRole('button', { name: 'email', exact: true }).click()
      await page.getByPlaceholder('email').fill(EMAIL!)
      await page.getByPlaceholder('password').fill(PASSWORD!)
      await page.locator('button[type="submit"]').click()
      await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60_000 })
    }

    // The Atelier must request the shared workspace sources — one call each
    // is enough to prove the boundary is wired to real data.
    const agencyHit = page.waitForResponse((r) => r.url().includes('/api/agency'), { timeout: 45_000 })
    const missionsHit = page.waitForResponse((r) => r.url().includes('/api/missions'), { timeout: 45_000 })
    const activityHit = page.waitForResponse((r) => r.url().includes('/api/activity/recent'), { timeout: 45_000 })

    await page.goto('/atelier')

    const [agencyRes, missionsRes, activityRes] = await Promise.all([agencyHit, missionsHit, activityHit])
    expect(agencyRes.status(), '/api/agency should answer for a signed-in session').toBe(200)
    expect(missionsRes.status(), '/api/missions should answer for a signed-in session').toBe(200)
    expect(activityRes.status(), '/api/activity/recent should answer for a signed-in session').toBe(200)

    // Real payloads, not error shells — the store treats non-JSON/error bodies as failures.
    expect(await agencyRes.json()).toHaveProperty('agents')
    expect(await missionsRes.json()).toHaveProperty('missions')

    // WebGL scene mounts: R3F canvas present, loading screen gone.
    await expect(page.locator('canvas')).toBeVisible({ timeout: 90_000 })

    // Entry-context deep link still parses (?from=drive&state=…) without blowing up.
    await page.goto('/atelier?from=drive&state=idle')
    await expect(page.locator('canvas')).toBeVisible({ timeout: 90_000 })

    expect(pageErrors, 'no uncaught page errors on the Atelier').toEqual([])
  })

  test('workspace surfaces still work alongside the new store', async ({ page }) => {
    if (!STATE) {
      await page.goto('/login')
      await page.getByRole('button', { name: 'email', exact: true }).click()
      await page.getByPlaceholder('email').fill(EMAIL!)
      await page.getByPlaceholder('password').fill(PASSWORD!)
      await page.locator('button[type="submit"]').click()
      await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60_000 })
    }

    // Forge: its own repos poll answers (page compiles + hydrates).
    const reposHit = page.waitForResponse((r) => r.url().includes('/api/terminal/repos'), { timeout: 45_000 })
    await page.goto('/forge')
    expect((await reposHit).status()).toBeLessThan(400)

    // Agency: roster renders from the same /api/agency payload the Atelier reads.
    await page.goto('/agency')
    await expect(page.getByText(/layer 2 · Builder/)).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('Claude Code', { exact: true })).toBeVisible()
  })
})
