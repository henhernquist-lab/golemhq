// Verifies Golem's visual state machine end to end against the REAL pure
// functions — no mocks of the logic under test:
//
//   deriveWorkspacePhase        (src/lib/workspace-state.ts)   — state truth
//   phaseToRoomEvent            (src/components/room/workspace-sync.ts)
//   EVENT_ACTIVITY_MAP          (src/components/room/constants.ts)
//   deriveGolemVisual           (src/components/room/golem-visual-state.ts)
//   composeWorkspaceSnapshot    — taskProgress / latestEvent derivation
//
// Required transitions (from the build spec):
//   idle → thinking, thinking → coding, coding → running, running → success,
//   running → error, waiting → coding, success → idle, error → idle
//
// Run: node --import ./scripts/verify-loader.mjs --experimental-strip-types \
//        scripts/verify-golem-visual-state.mjs

import { deriveWorkspacePhase, composeWorkspaceSnapshot, EMPTY_SNAPSHOT } from '../src/lib/workspace-state.ts'
import { phaseToRoomEvent, workerInfoFromSnapshot } from '../src/components/room/workspace-sync.ts'
import { EVENT_ACTIVITY_MAP } from '../src/components/room/constants.ts'
import {
  deriveGolemVisual,
  visualActivityOf,
  visualStationOf,
  GOLEM_STATE_TRIGGERS,
} from '../src/components/room/golem-visual-state.ts'
import { deriveAtelierDisplay } from '../src/components/room/atelier-display.ts'

let passed = 0
let failed = 0

function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) {
    passed++
    console.log(`  PASS ${name}`)
  } else {
    failed++
    console.error(`  FAIL ${name}\n       expected: ${JSON.stringify(expected)}\n       actual:   ${JSON.stringify(actual)}`)
  }
}

const NOW = Date.now()
const ISO = (msAgo) => new Date(NOW - msAgo).toISOString()
const MIN = 60_000

/** Baseline: every signal silent → deterministic idle. */
function baseInput(overrides = {}) {
  return {
    now: NOW,
    push: null,
    agents: [],
    activeMissions: [],
    recentlyCompleted: null,
    activity: null,
    missionFailureRecent: false,
    ...overrides,
  }
}

console.log('\n── Baseline ──')
check('all signals silent → idle', deriveWorkspacePhase(baseInput()), 'idle')

console.log('\n── Required transitions ──')

// idle → thinking: recent non-drive model usage goes active.
{
  const before = deriveWorkspacePhase(baseInput())
  const after = deriveWorkspacePhase(baseInput({ activity: { mode: 'chat', isActive: true, errorReason: null } }))
  console.log('  idle → thinking')
  check('  before is idle', before, 'idle')
  check('  chat usage active → thinking', after, 'thinking')
}

// thinking → coding: usage flips to drive (and equivalently: builder starts).
{
  const after = deriveWorkspacePhase(baseInput({ activity: { mode: 'drive', isActive: true, errorReason: null } }))
  const viaBuilder = deriveWorkspacePhase(
    baseInput({ agents: [{ live: 'running', layer: 2, lastEventAt: ISO(30_000) }] }),
  )
  console.log('  thinking → coding')
  check('  drive usage active → coding', after, 'coding')
  check('  layer-2 builder mid-run → coding', viaBuilder, 'coding')
}

// coding → running: mission in flight, no finer per-agent signal remains.
{
  const before = deriveWorkspacePhase(baseInput({ activity: { mode: 'drive', isActive: true, errorReason: null } }))
  const after = deriveWorkspacePhase(baseInput({ activeMissions: [{ status: 'running' }] }))
  console.log('  coding → running')
  check('  before is coding', before, 'coding')
  check('  mission running, no finer signal → running', after, 'running')
}

// running → success: mission completes inside COMPLETION_WINDOW_MS (90s).
{
  const before = deriveWorkspacePhase(baseInput({ activeMissions: [{ status: 'running' }] }))
  const after = deriveWorkspacePhase(
    baseInput({ recentlyCompleted: { status: 'completed', updatedAt: ISO(10_000) } }),
  )
  console.log('  running → success')
  check('  before is running', before, 'running')
  check('  completion 10s ago → success', after, 'success')
}

// running → error: a mission flips to failed within MISSION_ERROR_WINDOW_MS (2min).
{
  const before = deriveWorkspacePhase(baseInput({ activeMissions: [{ status: 'running' }] }))
  const after = deriveWorkspacePhase(baseInput({ activeMissions: [{ status: 'running' }], missionFailureRecent: true }))
  console.log('  running → error')
  check('  before is running', before, 'running')
  check('  fresh mission failure → error (outranks everything)', after, 'error')
}

// waiting → coding: approval gate clears and a builder picks the work up.
{
  const waiting = deriveWorkspacePhase(baseInput({ activeMissions: [{ status: 'awaiting_approval' }] }))
  const after = deriveWorkspacePhase(baseInput({ agents: [{ live: 'validating', layer: 3, lastEventAt: ISO(20_000) }] }))
  console.log('  waiting → coding')
  check('  awaiting_approval → waiting', waiting, 'waiting')
  check('  gate cleared + validator mid-run → coding', after, 'coding')
}

// success → idle: the completion window lapses with nothing else in flight.
{
  const before = deriveWorkspacePhase(baseInput({ recentlyCompleted: { status: 'completed', updatedAt: ISO(10_000) } }))
  const after = deriveWorkspacePhase(baseInput({ recentlyCompleted: { status: 'completed', updatedAt: ISO(91_000) } }))
  console.log('  success → idle')
  check('  completion 10s ago → success', before, 'success')
  check('  completion past 90s window → idle', after, 'idle')
}

// error → idle: both failure windows lapse (agent 10min, mission 2min).
{
  const freshAgentFail = deriveWorkspacePhase(baseInput({ agents: [{ live: 'failed', layer: 2, lastEventAt: ISO(5 * MIN) }] }))
  const lapsedAgentFail = deriveWorkspacePhase(baseInput({ agents: [{ live: 'failed', layer: 2, lastEventAt: ISO(11 * MIN) }] }))
  const freshMissionFail = deriveWorkspacePhase(baseInput({ missionFailureRecent: true }))
  console.log('  error → idle')
  check('  agent failed 5min ago → error', freshAgentFail, 'error')
  check('  agent failure past 10min → idle', lapsedAgentFail, 'idle')
  check('  fresh mission failure → error', freshMissionFail, 'error')
  // missionFailureRecent=false here — the store recomputes the flag per poll,
  // so expiry is expressed by the flag dropping, asserted via baseline above.
}

console.log('\n── Error outranks surface pushes (never mask a real failure) ──')
check(
  'push(coding) suppressed by fresh failure',
  deriveWorkspacePhase(baseInput({ missionFailureRecent: true, push: { phase: 'coding', until: NOW + 60_000 } })),
  'error',
)
check(
  'valid push honored when healthy',
  deriveWorkspacePhase(baseInput({ push: { phase: 'planning', until: NOW + 60_000 } })),
  'planning',
)

console.log('\n── Visual mapping reuses the single event pipeline (no second table) ──')
for (const state of Object.keys(GOLEM_STATE_TRIGGERS)) {
  const viaMap = EVENT_ACTIVITY_MAP[phaseToRoomEvent(state)]
  check(`visualActivityOf(${state})`, visualActivityOf(state), viaMap.activity)
  check(`visualStationOf(${state})`, visualStationOf(state), viaMap.station ?? null)
}

console.log('\n── Context exposure (deriveGolemVisual) ──')
{
  const snap = {
    ...EMPTY_SNAPSHOT,
    ready: true,
    version: 7,
    phase: 'coding',
    agents: [
      { id: 'a1', name: 'Claude Code', layer: 2, enabled: true, live: 'running', detail: 'executing a task', lastEventAt: ISO(30_000), currentTaskTitle: 'wire SSE reconnect' },
      { id: 'a2', name: 'Mission Planner', layer: 1, enabled: true, live: 'idle', detail: null, lastEventAt: ISO(9 * MIN), currentTaskTitle: null },
    ],
    activeMissions: [{ id: 'm1', repo: 'enry.agent', goal: 'ship atelier nav', status: 'running', updatedAt: ISO(60_000) }],
    taskProgress: { completed: 1, total: 3 },
    latestEvent: { type: 'task.status_changed', ts: ISO(15_000), agent: 'Claude Code' },
    activity: { mode: 'drive', modelLabel: 'glm-4.7', at: ISO(20_000), isActive: true, errorReason: null, errorSource: null },
    usageToday: { topModel: 'glm-4.7', requests: 42 },
    terminals: { count: 2, names: ['build', 'watch'] },
  }
  const v = deriveGolemVisual(snap)
  console.log('  state/context fields')
  check('  state follows snapshot phase', v.state, 'coding')
  check('  activeAgent is the mid-run builder', v.activeAgent, 'Claude Code')
  check('  activeTask from real event payload', v.activeTask, 'wire SSE reconnect')
  check('  currentModel prefers live activity label', v.currentModel, 'glm-4.7')
  check('  progress passes through untouched', v.progress, { completed: 1, total: 3 })
  check('  terminalActivity passes through', v.terminalActivity, { count: 2, names: ['build', 'watch'] })
  check('  latestEvent passes through', v.latestEvent, { type: 'task.status_changed', ts: ISO(15_000), agent: 'Claude Code' })
  check('  reason names the builder', v.reason, 'Claude Code executing a task')

  const again = deriveGolemVisual(snap)
  check('deterministic: same snapshot → identical output', again, v)

  const empty = deriveGolemVisual(EMPTY_SNAPSHOT)
  check('empty snapshot degrades to idle/null context', [empty.state, empty.activeAgent, empty.progress], ['idle', null, null])

  // HUD line assembly still works off the same snapshot (workerInfoFromSnapshot).
  const info = workerInfoFromSnapshot(snap, {})
  check('workerInfo taskLine prefixes busy agent', info.taskLine, 'Claude Code: wire SSE reconnect')
}

console.log('\n── composeWorkspaceSnapshot derives taskProgress + latestEvent from raw payloads ──')
{
  const prev = { ...EMPTY_SNAPSHOT }
  const raw = {
    agency: {
      agents: [{ id: 'a1', name: 'Claude Code', layer: 2, enabled: true }],
      activity: [
        { id: 'e3', missionId: 'm1', taskId: 't2', ts: ISO(5_000), type: 'task.created', payload: { title: 'second task' } },
        { id: 'e2', missionId: 'm1', taskId: 't1', ts: ISO(10_000), type: 'task.status_changed', payload: { to: 'complete' } },
        { id: 'e1', missionId: 'm1', taskId: 't1', ts: ISO(20_000), type: 'task.created', payload: { title: 'first task' } },
      ],
    },
    missions: { missions: [{ id: 'm1', repo: 'enry.agent', goal: 'g', status: 'running', updatedAt: ISO(1_000) }] },
    activity: { isActive: false },
    usage: null,
  }
  const snap = composeWorkspaceSnapshot(prev, raw, { wantUsage: false })
  console.log('  derived fields')
  check('phase from running mission', snap.phase, 'running')
  check('taskProgress counts created vs complete', snap.taskProgress && [snap.taskProgress.completed, snap.taskProgress.total], [1, 2])
  check('latestEvent is newest ts across events', snap.latestEvent?.type, 'task.created')
  check('latestEvent names its agent (or null)', snap.latestEvent?.agent ?? null, null)

  const stale = composeWorkspaceSnapshot({ ...snap }, { agency: null, missions: null, activity: null, usage: null }, { wantUsage: false, push: null })
  check('failed sources keep previous derived values', stale.taskProgress, snap.taskProgress)

  const noTasks = composeWorkspaceSnapshot(prev, { ...raw, agency: { agents: [], activity: [] } }, { wantUsage: false })
  check('agency ok but no task creations → progress null', noTasks.taskProgress, null)
}

console.log('\n── Atelier display adapter (atelier-display.ts) ──')
{
  // Empty snapshot — the "no active task / no active agent" posture.
  const empty = deriveAtelierDisplay(EMPTY_SNAPSHOT)
  check('empty: ready=false', empty.ready, false)
  check('empty: degraded=false', empty.degraded, false)
  check('empty: no agent', empty.agent, null)
  check('empty: no task', empty.task, null)
  check('empty: missions zeroed', [empty.missions.active, empty.missions.total], [0, null])
  check('empty: terminals zeroed', [empty.terminals.total, empty.terminals.active], [0, null])
  check('empty: no latest activity', empty.latestActivity, null)
  check('empty: no error', empty.error, null)

  // Busy snapshot — agent + task + model + progress + terminals all present.
  const busySnap = {
    ...EMPTY_SNAPSHOT,
    ready: true,
    phase: 'coding',
    workspaceTab: 'command',
    agents: [
      { id: 'a1', name: 'Claude Code', layer: 2, enabled: true, live: 'running', detail: 'executing a task', lastEventAt: ISO(30_000), currentTaskTitle: 'wire SSE reconnect' },
    ],
    activeMissions: [{ id: 'm1', repo: 'enry.agent', goal: 'ship atelier nav', status: 'running', updatedAt: ISO(60_000) }],
    missionCount: 7,
    activeTaskStatus: 'running',
    taskProgress: { completed: 1, total: 3 },
    activity: { mode: 'drive', modelLabel: 'glm-4.7', at: ISO(20_000), isActive: true, errorReason: null, errorSource: null },
    usageToday: { topModel: 'glm-4.7', requests: 42 },
    terminals: { count: 4, names: ['build', 'watch', 'db', 'logs'] },
    latestEvent: { type: 'task.status_changed', ts: ISO(15_000), agent: 'Claude Code' },
  }
  const d = deriveAtelierDisplay(busySnap)
  check('busy: phase follows snapshot', d.phase, 'coding')
  check('busy: workspace tab passthrough', d.workspace, 'command')
  check('busy: agent flattened', [d.agent?.name, d.agent?.status, d.agent?.model, d.agent?.layer], ['Claude Code', 'running', 'glm-4.7', 2])
  check('busy: task flattened with real status + ratio', [d.task?.title, d.task?.status, d.task?.progress], ['wire SSE reconnect', 'running', 1 / 3])
  check('busy: mission counts real', d.missions, { active: 1, total: 7 })
  check('busy: multiple terminals counted', [d.terminals.total, d.terminals.names.length], [4, 4])
  check('busy: terminal liveness stays null (not fabricated)', d.terminals.active, null)
  check('busy: latestActivity joins type+agent', d.latestActivity, 'task.status_changed · Claude Code')

  const again = deriveAtelierDisplay(busySnap)
  check('adapter deterministic: same snapshot → identical output', again, d)

  // Builder mid-run but NO task title in events — "no active task" while busy.
  const noTitle = deriveAtelierDisplay({
    ...busySnap,
    agents: [{ id: 'a1', name: 'Gemini CLI', layer: 2, enabled: true, live: 'running', detail: null, lastEventAt: ISO(30_000), currentTaskTitle: null }],
  })
  check('busy agent without task title → task null', noTitle.task, null)
  check('...while agent still shown', noTitle.agent?.name, 'Gemini CLI')

  // Mission running with NO agent signal — "no active agent" posture.
  const noAgent = deriveAtelierDisplay({ ...busySnap, agents: [], phase: 'running' })
  check('running mission without agent signal → agent null', noAgent.agent, null)

  // Error reason surfaces verbatim; healthy snapshot has none.
  const errState = deriveAtelierDisplay({ ...busySnap, phase: 'error', activity: { ...busySnap.activity, isActive: false, errorReason: 'SPRITES_TOKEN rejected', errorSource: 'terminal' } })
  check('error: reason surfaced with source', errState.error, 'terminal: SPRITES_TOKEN rejected')
  check('healthy: no invented error', d.error, null)

  // Completion event passthrough.
  const done = deriveAtelierDisplay({ ...busySnap, recentlyCompleted: { id: 'm9', repo: 'golemhq/enry.agent', goal: 'land it', status: 'completed', updatedAt: ISO(10_000) } })
  check('completion event exposed', [done.completionEvent?.repo, done.completionEvent?.goal], ['golemhq/enry.agent', 'land it'])
}

console.log('\n── Propagation through polls (compose → derive chain) ──')
{
  // Each step is one poll: previous snapshot feeds composeWorkspaceSnapshot,
  // and BOTH derived layers (machine + adapter) must follow. This is the
  // "workspace changes propagate" proof end to end.
  let snap = EMPTY_SNAPSHOT
  const step = (label, raw, opts) => {
    snap = composeWorkspaceSnapshot(snap, raw, opts ?? { wantUsage: false })
    return { snap, display: deriveAtelierDisplay(snap), visual: deriveGolemVisual(snap).state }
  }
  const A = (name, actual, expected) => check(name, actual, expected)

  // idle
  let r = step('poll1', { agency: { agents: [], activity: [] }, missions: { missions: [] }, activity: { isActive: false }, usage: null })
  A('idle: machine state', r.visual, 'idle')
  A('idle: adapter follows', r.display.phase, 'idle')

  // idle → thinking (chat usage goes active)
  r = step('poll2', { agency: { agents: [], activity: [] }, missions: { missions: [] }, activity: { mode: 'chat', isActive: true }, usage: null })
  A('thinking: machine state', r.visual, 'thinking')
  A('thinking: adapter follows', r.display.phase, 'thinking')

  // thinking → coding (a builder starts; events carry its name + task)
  r = step('poll3', {
    agency: {
      agents: [{ id: 'b1', name: 'Claude Code', layer: 2, enabled: true }],
      activity: [
        { id: 'e2', missionId: 'm1', taskId: 't1', ts: ISO(5_000), type: 'task.status_changed', payload: { agent: 'Claude Code', to: 'running' } },
        { id: 'e1', missionId: 'm1', taskId: 't1', ts: ISO(9_000), type: 'task.created', payload: { agent: 'Claude Code', title: 'wire SSE reconnect' } },
      ],
    },
    missions: { missions: [{ id: 'm1', repo: 'enry.agent', goal: 'g', status: 'running', updatedAt: ISO(4_000) }] },
    activity: { isActive: false },
    usage: null,
  })
  A('coding: machine state', r.visual, 'coding')
  A('coding: adapter agent appears', r.display.agent?.name, 'Claude Code')
  A('coding: adapter task appears', r.display.task?.title, 'wire SSE reconnect')
  A('coding: newest status change is real', r.display.task?.status, 'running')

  // coding → running: the builder's task flips to complete (agent goes idle)
  // while the mission is still in flight — exactly the "finer signal ends"
  // condition the machine's precedence defines. Agent-derived state does not
  // expire on a clock; a LATER EVENT is what clears it.
  r = step('poll4', {
    agency: {
      agents: [{ id: 'b1', name: 'Claude Code', layer: 2, enabled: true }],
      activity: [
        { id: 'e3', missionId: 'm1', taskId: 't1', ts: ISO(2_000), type: 'task.status_changed', payload: { agent: 'Claude Code', to: 'complete' } },
        { id: 'e2', missionId: 'm1', taskId: 't1', ts: ISO(5_000), type: 'task.status_changed', payload: { agent: 'Claude Code', to: 'running' } },
        { id: 'e1', missionId: 'm1', taskId: 't1', ts: ISO(9_000), type: 'task.created', payload: { agent: 'Claude Code', title: 'wire SSE reconnect' } },
      ],
    },
    missions: { missions: [{ id: 'm1', repo: 'enry.agent', goal: 'g', status: 'running', updatedAt: ISO(30 * MIN) }] },
    activity: { isActive: false },
    usage: null,
  })
  A('running: machine state', r.visual, 'running')
  A('running: adapter follows', r.display.phase, 'running')
  A('running: no mid-run agent shown', r.display.agent, null)

  // running → success
  r = step('poll5', {
    agency: { agents: [{ id: 'b1', name: 'Claude Code', layer: 2, enabled: true }], activity: [] },
    missions: { missions: [{ id: 'm1', repo: 'enry.agent', goal: 'g', status: 'completed', updatedAt: ISO(8_000) }] },
    activity: { isActive: false },
    usage: null,
  })
  A('success: machine state', r.visual, 'success')
  A('success: completion event propagates to adapter', r.display.completionEvent?.repo, 'enry.agent')

  // success → idle (window lapses on a later poll)
  r = step('poll6', {
    agency: { agents: [{ id: 'b1', name: 'Claude Code', layer: 2, enabled: true }], activity: [] },
    missions: { missions: [{ id: 'm1', repo: 'enry.agent', goal: 'g', status: 'completed', updatedAt: ISO(95_000) }] },
    activity: { isActive: false },
    usage: null,
  })
  A('idle again: machine state', r.visual, 'idle')
  A('idle again: completion flag cleared in adapter', r.display.completionEvent, null)

  // → error via a fresh failure carrying a reason
  r = step('poll7', {
    agency: { agents: [{ id: 'b1', name: 'Claude Code', layer: 2, enabled: true }], activity: [] },
    missions: { missions: [{ id: 'm1', repo: 'enry.agent', goal: 'g', status: 'failed', updatedAt: ISO(20_000) }] },
    activity: { isActive: false, error: { source: 'cruise', reason: 'runner exited 1' } },
    usage: null,
  })
  A('error: machine state', r.visual, 'error')
  A('error: adapter surfaces the reason', r.display.error, 'cruise: runner exited 1')

  // Degradation: every source fails on a poll AFTER data existed → flagged,
  // last real values retained (stale data visible but honest).
  const before = snap
  const dead = composeWorkspaceSnapshot(before, { agency: null, missions: null, activity: null, usage: null }, { wantUsage: true })
  const dd = deriveAtelierDisplay(dead)
  check('degraded: flagged when all sources fail with data retained', dd.degraded, true)
  check('degraded: last real mission count kept', dd.missions.total, before.missionCount)

  // Cold total failure with nothing ever fetched is NOT degradation.
  const coldDead = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, { agency: null, missions: null, activity: null, usage: null }, { wantUsage: true })
  check('cold failure with no data is not degraded', deriveAtelierDisplay(coldDead).degraded, false)

  // Mission counts from a multi-mission payload.
  const many = composeWorkspaceSnapshot(
    EMPTY_SNAPSHOT,
    {
      agency: { agents: [], activity: [] },
      missions: {
        missions: [
          { id: '1', repo: 'r', goal: 'g', status: 'running', updatedAt: ISO(1_000) },
          { id: '2', repo: 'r', goal: 'g', status: 'awaiting_approval', updatedAt: ISO(2_000) },
          { id: '3', repo: 'r', goal: 'g', status: 'planning', updatedAt: ISO(3_000) },
          { id: '4', repo: 'r', goal: 'g', status: 'completed', updatedAt: ISO(60 * MIN) },
          { id: '5', repo: 'r', goal: 'g', status: 'failed', updatedAt: ISO(61 * MIN) },
        ],
      },
      activity: { isActive: false },
      usage: null,
    },
    { wantUsage: false },
  )
  check('missions: active vs tracked counts', deriveAtelierDisplay(many).missions, { active: 3, total: 5 })

  // Rapid changes: consecutive polls flipping surface mode resolve in order,
  // deterministically, on a clean base (no lingering agents outrank them).
  const rapid = []
  let rsnap = EMPTY_SNAPSHOT
  for (const mode of ['chat', 'drive', 'chat', 'drive']) {
    rsnap = composeWorkspaceSnapshot(
      rsnap,
      { agency: { agents: [], activity: [] }, missions: { missions: [] }, activity: { mode, isActive: true }, usage: null },
      { wantUsage: false },
    )
    rapid.push(rsnap.phase)
  }
  A('rapid flips resolve in order', rapid.join(','), 'thinking,coding,thinking,coding')
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed > 0 ? 1 : 0)
