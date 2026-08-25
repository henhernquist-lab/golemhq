import { test, expect } from 'playwright/test'

/**
 * Proves Atelier object navigation is REAL — clicking a surface control
 * must land the user on the corresponding Golem HQ route, and contextual
 * entry (?from=…) must come back into the room cleanly.
 *
 * Covered paths (all through the same dispatcher the 3D hotspots use):
 *   OPEN_COMMAND  → /forge?tab=command   (main workstation)
 *   OPEN_FORGE    → /forge               (monitor array / forge racks)
 *   OPEN_MISSIONS → /forge?tab=missions  (whiteboard)
 *   OPEN_AGENCY   → /forge?tab=agency    (ops bench)
 * Return trip: /atelier?from=<surface> seeds entry context without errors.
 *
 * Same credential guard as atelier-integration.spec.ts — skips unless E2E
 * credentials or a pre-minted storage state exist. DOM/network assertions
 * only; no fabricated content.
 */
const EMAIL = process.env.E2E_EMAIL
const PASSWORD = process.env.E2E_PASSWORD
const STATE = process.env.ATELIER_E2E_STATE
test.use(STATE ? { storageState: STATE } : {})

async function signIn(page: import('playwright/test').Page) {
  if (STATE) return
  await page.goto('/login')
  await page.getByRole('button', { name: 'email', exact: true }).click()
  await page.getByPlaceholder('email').fill(EMAIL!)
  await page.getByPlaceholder('password').fill(PASSWORD!)
  await page.locator('button[type="submit"]').click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60_000 })
}

test.describe('atelier navigation', () => {
  test.skip(!EMAIL || !PASSWORD, 'Set E2E_EMAIL and E2E_PASSWORD to run the Atelier navigation test.')

  const cases: Array<{ action: string; path: string; query?: Record<string, string> }> = [
    { action: 'OPEN_COMMAND', path: '/forge', query: { tab: 'command' } },
    { action: 'OPEN_FORGE', path: '/forge' },
    { action: 'OPEN_MISSIONS', path: '/forge', query: { tab: 'missions' } },
    { action: 'OPEN_AGENCY', path: '/forge', query: { tab: 'agency' } },
  ]

  for (const c of cases) {
    test(`overlay ${c.action} lands on ${c.path}${c.query ? `?${new URLSearchParams(c.query)}` : ''}`, async ({ page }) => {
      const pageErrors: string[] = []
      page.on('pageerror', (err) => pageErrors.push(String(err)))

      await signIn(page)
      await page.goto('/atelier')
      await expect(page.locator('canvas')).toBeVisible({ timeout: 90_000 })

      // The Surfaces row drives the exact same dispatchAction() the invisible
      // 3D object hotspots call — one navigation layer, two affordances.
      await page.getByTestId(`atelier-nav-${c.action}`).click()

      const target = new URL(c.path, page.url())
      for (const [k, v] of Object.entries(c.query ?? {})) target.searchParams.set(k, v)
      await page.waitForURL((url) => url.pathname === target.pathname && url.search === target.search, { timeout: 30_000 })
      expect(pageErrors, 'no uncaught page errors during navigation').toEqual([])
    })
  }

  test('contextual return trips (?from=surface) mount the room without errors', async ({ page }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(String(err)))

    await signIn(page)
    for (const from of ['command', 'missions', 'agency', 'forge']) {
      await page.goto(`/atelier?from=${from}&state=idle`)
      await expect(page.locator('canvas')).toBeVisible({ timeout: 90_000 })
    }
    expect(pageErrors, 'no uncaught page errors across return trips').toEqual([])
  })
})
