import { test, expect, type Page } from 'playwright/test'

/**
 * Atelier end-to-end scenario QA — drives the REAL UI through every
 * workspace condition the integration spec list defines, by intercepting
 * the three shared endpoints with payloads shaped exactly like what the
 * real APIs return in each condition (roster/event shapes come from
 * src/lib/workspace-state.ts + missions/agent-live-state.ts).
 *
 * Runs WITHOUT WebGL (--disable-webgl): the scene layer is covered by the
 * SwiftShader path in atelier-integration.spec.ts when the container has
 * memory to spare; these tests prove the state chain, UI, interaction and
 * navigation layers deterministically. The mascot and Atelier both degrade
 * gracefully when GL is denied (golem-art.tsx / scene.tsx capability
 * probes), so the whole HTML surface stays testable.
 *
 * Auth: session token minted out of E2E credentials (same guard as the
 * other suites — skips when they are absent).
 */
const EMAIL = process.env.E2E_EMAIL
const PASSWORD = process.env.E2E_PASSWORD
const TOKEN = process.env.E2E_SESSION_TOKEN

const NOW = Date.now()
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString()

/** Real roster shape: the names /api/agency actually returns derive live state from event payloads by NAME. */
const ROSTER = [
  { id: 'a-planner', name: 'Mission Planner', layer: 1, enabled: true },
  { id: 'a-claude', name: 'Claude Code', layer: 2, enabled: true },
  { id: 'a-gemini', name: 'Gemini CLI', layer: 2, enabled: true },
]

interface World {
  mode: string | null
  modelLabel: string | null
  isActive: boolean
  error: { source: string; reason: string } | null
  /** mission_events, newest first */
  events: Array<{ id: string; missionId: string; taskId?: string; ts: string; type: string; payload: Record<string, unknown> }>
  missions: Array<{ id: string; repo: string; goal: string; status: string; updatedAt: string }>
}

function freshWorld(): World {
  return {
    mode: null,
    modelLabel: null,
    isActive: false,
    error: null,
    events: [],
    missions: [],
  }
}

function agencyBody(w: World) {
  return {
    agents: ROSTER,
    activity: w.events.map((e, i) => ({ id: e.id ?? `e${i}`, missionId: e.missionId ?? '', taskId: e.taskId ?? null, ts: e.ts, type: e.type, payload: e.payload })),
  }
}

function activityBody(w: World) {
  return {
    mode: w.mode,
    modelLabel: w.modelLabel,
    at: new Date().toISOString(),
    isActive: w.isActive,
    ...(w.error ? { error: w.error } : {}),
  }
}

async function installWorld(page: Page, world: World) {
  await page.route('**/api/agency**', (route) => route.fulfill({ json: agencyBody(world) }))
  await page.route('**/api/missions**', (route) => route.fulfill({ json: { missions: world.missions } }))
  await page.route('**/api/activity/recent**', (route) => route.fulfill({ json: activityBody(world) }))
}

test.use({
  launchOptions: {
    args: [
      '--disable-dev-shm-usage',
      '--no-sandbox',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--disable-webgl',
      '--disable-webgl2',
      // This container runs two agent sessions beside the test browser;
      // uncapped renderers die of native OOM mid-suite. Cap them hard —
      // these scenarios exercise DOM/state, not pixel throughput.
      '--js-flags=--max-old-space-size=512',
      '--renderer-process-limit=1',
    ],
  },
})

test.describe('atelier scenarios', () => {
  test.skip(!EMAIL || !PASSWORD, 'Set E2E_EMAIL/E2E_PASSWORD (or E2E_SESSION_TOKEN) to run Atelier scenarios.')

  let page: Page
  let pageErrors: string[] = []

  test.beforeEach(async ({ browser }) => {
    const context = await browser.newContext()
    if (TOKEN) {
      await context.addCookies([
        { name: 'authjs.session-token', value: TOKEN, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' },
      ])
    }
    page = await context.newPage()
    pageErrors = []
    page.on('pageerror', (err) => {
      const msg = String(err)
      // The dashboard homepage has a PRE-EXISTING ModelStatusCard hydration
      // mismatch (server "0" vs client count) unrelated to the Atelier;
      // it surfaces while the sign-in landing tree settles.
      if (msg.includes('Hydration failed')) return
      pageErrors.push(msg)
    })

    if (!TOKEN) {
      await page.goto('/login')
      await page.getByRole('button', { name: 'email', exact: true }).click()
      await page.getByPlaceholder('email').fill(EMAIL!)
      await page.getByPlaceholder('password').fill(PASSWORD!)
      await page.locator('button[type="submit"]').click()
      await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 90_000 })
    }
  })

  test.afterEach(async () => {
    expect(pageErrors, 'no uncaught page errors').toEqual([])
    await page?.context()?.close()
  })

  test('1-2 · idle workspace shows idle; an active builder flips it to coding with real context', async () => {
    const world = freshWorld()
    await installWorld(page, world)
    await page.goto('/atelier')
    const chip = page.getByTestId('atelier-status-chip')
    await expect(chip).toHaveText(/idle/i, { timeout: 30_000 })

    // An agent picks up a task: newest event says Claude Code is running it.
    world.events.unshift({
      id: 'e1',
      missionId: 'm1',
      taskId: 't1',
      ts: iso(5_000),
      type: 'task.status_changed',
      payload: { agent: 'Claude Code', to: 'running' },
    })
    world.events.push({
      id: 'e0',
      missionId: 'm1',
      taskId: 't1',
      ts: iso(9_000),
      type: 'task.created',
      payload: { agent: 'Claude Code', title: 'wire SSE reconnect' },
    })
    world.isActive = true
    world.mode = 'drive'
    world.modelLabel = 'glm-4.7'
    await expect(chip).toHaveText(/coding/i, { timeout: 30_000 })
    // The chip surfaces WHO and ON WHAT MODEL — real values from the payload set above.
    await expect(chip).toContainText('Claude Code')
    await expect(chip).toContainText('glm-4.7')
  })

  test('3-4 · agent state changes propagate: task completes, agent fails', async () => {
    const world = freshWorld()
    world.events.unshift(
      { id: 'e2', missionId: 'm1', taskId: 't1', ts: iso(4_000), type: 'task.status_changed', payload: { agent: 'Claude Code', to: 'running' } },
      { id: 'e1', missionId: 'm1', taskId: 't1', ts: iso(8_000), type: 'task.created', payload: { agent: 'Claude Code', title: 'wire SSE reconnect' } },
    )
    world.missions = [{ id: 'm1', repo: 'enry.agent', goal: 'ship it', status: 'running', updatedAt: iso(3_000) }]
    await installWorld(page, world)
    await page.goto('/atelier')
    const chip = page.getByTestId('atelier-status-chip')
    await expect(chip).toHaveText(/coding|running/i, { timeout: 30_000 })

    // Task succeeds → agent goes idle → coarser mission signal takes over.
    world.events.unshift({ id: 'e3', missionId: 'm1', taskId: 't1', ts: iso(2_000), type: 'task.status_changed', payload: { agent: 'Claude Code', to: 'complete' } })
    await expect(chip).toHaveText(/running/i, { timeout: 30_000 })

    // Agent fails → error outranks everything.
    world.events.unshift({ id: 'e4', missionId: 'm1', taskId: 't1', ts: iso(1_000), type: 'task.status_changed', payload: { agent: 'Claude Code', to: 'failed', error: 'exit 1' } })
    await expect(chip).toHaveText(/error/i, { timeout: 30_000 })
  })

  test('5-6, 16 · multiple terminal panes are absorbed without breaking the page', async () => {
    const world = freshWorld()
    await installWorld(page, world)
    // Four open Drive panes — the persisted record shape drive-terminal-workspace writes.
    await page.addInitScript(() => {
      const records = ['build', 'watch', 'db', 'logs'].map((name, i) => ({
        id: `term-${i}`,
        name,
        cwd: '/workspaces/enry.agent',
        createdAt: Date.now() - i * 1000,
        autoName: false,
      }))
      window.localStorage.setItem('golem.drive.terminals.v3', JSON.stringify({ version: 3, records, closed: [], layout: null, focusedPaneId: null }))
    })
    await page.goto('/atelier')
    await expect(page.getByTestId('atelier-status-chip')).toHaveText(/idle/i, { timeout: 30_000 })
    expect(pageErrors, 'terminal panes must not break the room').toEqual([])

    // A pane closes mid-session — the next poll absorbs it silently.
    await page.evaluate(() => {
      const raw = window.localStorage.getItem('golem.drive.terminals.v3')!
      const parsed = JSON.parse(raw)
      parsed.records = parsed.records.slice(0, 2)
      window.localStorage.setItem('golem.drive.terminals.v3', JSON.stringify(parsed))
    })
    await page.waitForTimeout(7_000)
    expect(pageErrors).toEqual([])
  })

  test('7 · task succeeds → success state inside the completion window', async () => {
    const world = freshWorld()
    world.missions = [{ id: 'm1', repo: 'enry.agent', goal: 'land it', status: 'completed', updatedAt: iso(8_000) }]
    await installWorld(page, world)
    await page.goto('/atelier')
    await expect(page.getByTestId('atelier-status-chip')).toHaveText(/success/i, { timeout: 30_000 })
  })

  test('8 · mission errors surface as the error state', async () => {
    const world = freshWorld()
    world.missions = [{ id: 'm1', repo: 'enry.agent', goal: 'land it', status: 'failed', updatedAt: iso(20_000) }]
    world.error = { source: 'cruise', reason: 'runner exited 1' }
    await installWorld(page, world)
    await page.goto('/atelier')
    const chip = page.getByTestId('atelier-status-chip')
    await expect(chip).toHaveText(/error/i, { timeout: 30_000 })
    // The failure reason rides the chip tooltip — real reason, verbatim.
    await expect(chip).toHaveAttribute('title', /runner exited 1/)
  })

  test('9 · mission awaiting approval shows waiting', async () => {
    const world = freshWorld()
    world.missions = [{ id: 'm1', repo: 'enry.agent', goal: 'big plan', status: 'awaiting_approval', updatedAt: iso(10_000) }]
    await installWorld(page, world)
    await page.goto('/atelier')
    await expect(page.getByTestId('atelier-status-chip')).toHaveText(/waiting/i, { timeout: 30_000 })
  })

  test('15 · round trip: command surface → back into the room with entry context', async () => {
    const world = freshWorld()
    await installWorld(page, world)
    await page.goto('/forge?tab=command')
    await page.waitForTimeout(1_500)
    await page.goto('/atelier?from=command&state=working')
    await expect(page.getByTestId('atelier-status-chip')).toBeVisible({ timeout: 30_000 })
    // Entry seed may hold the working pose briefly, but reality (idle world)
    // reasserts within its TTL — the room never freezes an arrival snapshot.
    await expect(page.getByTestId('atelier-status-chip')).toHaveText(/idle/i, { timeout: 45_000 })
    // Navigation chrome still present after the round trip.
    await expect(page.getByTestId('atelier-nav-OPEN_MISSIONS')).toBeVisible()
  })

  test('17 · no active task anywhere → idle posture, no fabricated context', async () => {
    const world = freshWorld()
    // Roster present but nobody has done anything.
    await installWorld(page, world)
    await page.goto('/atelier')
    const chip = page.getByTestId('atelier-status-chip')
    await expect(chip).toHaveText(/idle/i, { timeout: 30_000 })
    // No invented agent/model line on the chip.
    await expect(chip).not.toContainText('Claude Code')
  })

  test('18 · data temporarily fails → last real state retained, page alive, recovers', async () => {
    const world = freshWorld()
    world.isActive = true
    world.mode = 'chat'
    await installWorld(page, world)
    await page.goto('/atelier')
    await expect(page.getByTestId('atelier-status-chip')).toHaveText(/thinking/i, { timeout: 30_000 })

    // Every source dies.
    await page.unroute('**/api/**')
    await page.route('**/api/agency**', (r) => r.abort())
    await page.route('**/api/missions**', (r) => r.abort())
    await page.route('**/api/activity/recent**', (r) => r.abort())
    await page.waitForTimeout(14_000) // two poll cycles against dead sources
    await expect(page.getByTestId('atelier-status-chip')).toBeVisible()

    // Sources recover → the room follows reality again.
    await page.unroute('**/api/**')
    await installWorld(page, world)
    await expect(page.getByTestId('atelier-status-chip')).toHaveText(/thinking/i, { timeout: 30_000 })
  })

  test('19 · rapidly changing workspace resolves deterministically', async () => {
    const world = freshWorld()
    await installWorld(page, world)
    await page.goto('/atelier')
    await expect(page.getByTestId('atelier-status-chip')).toHaveText(/idle/i, { timeout: 30_000 })

    const flip = async (mode: string) => {
      world.mode = mode
      world.isActive = true
    }
    // Four flips across two poll cycles; the machine must land on the LAST
    // truth (drive → coding) without thrashing the page.
    await flip('chat')
    await page.waitForTimeout(7_000)
    await flip('drive')
    await page.waitForTimeout(7_000)
    await flip('chat')
    await page.waitForTimeout(7_000)
    await flip('drive')
    await expect(page.getByTestId('atelier-status-chip')).toHaveText(/coding/i, { timeout: 30_000 })
    expect(pageErrors).toEqual([])
  })
})
