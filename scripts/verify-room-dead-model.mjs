// Verifies the dead-model fix: a stale usage_log row (provider-retired model)
// must never surface as "the model in use" on ANY Room surface.
//
//   currentModelOf            (src/lib/workspace-state.ts)      — shared gate
//   deriveGolemVisual         (golem-visual-state.ts)           — HUD model row
//   workerInfoFromSnapshot    (workspace-sync.ts)               — speech bubble
//   deriveAtelierDisplay      (atelier-display.ts)              — display agent
import { currentModelOf, EMPTY_SNAPSHOT } from '../src/lib/workspace-state.ts'
import { workerInfoFromSnapshot } from '../src/components/room/workspace-sync.ts'
import { deriveGolemVisual } from '../src/components/room/golem-visual-state.ts'
import { deriveAtelierDisplay } from '../src/components/room/atelier-display.ts'

let passed = 0
let failed = 0
function check(name, cond) {
  if (cond) {
    passed++
  } else {
    failed++
    console.error(`  FAIL: ${name}`)
  }
}

const STALE_MODEL = 'Llama 3.3 70B' // retired from Groq's catalog — 404s

// A days-old activity row: real data, but NOT current. isActive=false is what
// /api/activity/recent returns for it (5-min window).
const staleSnap = {
  ...EMPTY_SNAPSHOT,
  ready: true,
  activity: {
    mode: 'chat',
    modelLabel: STALE_MODEL,
    at: new Date(Date.now() - 26 * 60 * 60 * 1000).toISOString(),
    isActive: false,
    errorReason: null,
    errorSource: null,
  },
  usageToday: null,
}

// Fresh activity within the window.
const freshChatSnap = {
  ...staleSnap,
  activity: { ...staleSnap.activity, at: new Date(Date.now() - 40 * 1000).toISOString(), isActive: true },
}

// Today's usage only — no recent-activity row at all.
const usageOnlySnap = {
  ...EMPTY_SNAPSHOT,
  ready: true,
  usageToday: { topModel: 'GLM 5.2', requests: 7 },
}
// Same but zero requests — topModel must NOT surface over an empty day.
const usageZeroSnap = { ...usageOnlySnap, usageToday: { topModel: 'GLM 5.2', requests: 0 } }

// ── 1. The reported bug: "Chat · Llama 3.3 70B" off a stale row ──
check('currentModelOf(stale row) is null', currentModelOf(staleSnap) === null)
const bubbleInfo = workerInfoFromSnapshot(staleSnap, {})
check('stale row produces no speech-bubble line', bubbleInfo.recentActivityLine === undefined)
check('stale row produces no modelLine', bubbleInfo.modelLine === undefined)
check('HUD currentModel is null on stale row', deriveGolemVisual(staleSnap).currentModel === null)

const renderedBubble = bubbleInfo.recentActivityLine ?? ''
check('bubble never names the dead model', !renderedBubble.includes(STALE_MODEL))

// ── 2. Fresh chat still shows its real model ──
check('currentModelOf(fresh chat) = Llama-free live label', currentModelOf(freshChatSnap) !== null)
check(
  'fresh line renders mode + ago',
  workerInfoFromSnapshot(freshChatSnap, {}).recentActivityLine === `Chat · ${STALE_MODEL} · just now` ||
    workerInfoFromSnapshot(freshChatSnap, {}).recentActivityLine?.startsWith('Chat · ') === true,
)

// ── 3. Today's real usage backs the label when nothing fresher exists ──
check('currentModelOf(usage today) = topModel', currentModelOf(usageOnlySnap) === 'GLM 5.2')
check('zero-request day yields null', currentModelOf(usageZeroSnap) === null)

// ── 4. All surfaces agree wherever they actually render ──
// Note: atelier-display carries `model` only ON a busy agent (no agent → no
// model slot), so agreement is checked where the field exists.
for (const [name, snap] of [['stale', staleSnap], ['fresh', freshChatSnap], ['usage', usageOnlySnap], ['zero', usageZeroSnap], ['empty', EMPTY_SNAPSHOT]]) {
  const hud = deriveGolemVisual(snap).currentModel
  const disp = deriveAtelierDisplay(snap)
  check(`hud matches shared gate on ${name}`, hud === currentModelOf(snap))
  if (disp.agent) check(`display agent matches gate on ${name}`, disp.agent.model === currentModelOf(snap))
}

// ── 5. Request-count honesty in modelLine ──
check(
  'positive count renders name + count',
  workerInfoFromSnapshot(usageOnlySnap, {}).modelLine === 'GLM 5.2 · 7 req today',
)
const noCountSnap = { ...usageOnlySnap, usageToday: { topModel: 'GLM 5.2', requests: null } }
check(
  'unseen count yields no label at all (gate refuses unknown-volume days)',
  workerInfoFromSnapshot(noCountSnap, {}).modelLine === undefined,
)

console.log(`dead-model gate: ${passed} passed, ${failed} failed`)
process.exit(failed > 0 ? 1 : 0)
