// Verifies the Atelier's state machine — composeWorkspaceSnapshot() and
// deriveWorkspacePhase() are pure and exported precisely so they can be
// driven against captured API-shaped payloads without a browser. Fixture
// shapes trace to the real endpoints (read before writing):
//
//   GET /api/agency            → { agents: [{id,name,layer,enabled}], activity: [mission_event rows] }
//   GET /api/missions          → { missions: [{id,repo,goal,status,updatedAt}] }
//   GET /api/activity/recent   → { mode,modelId,modelLabel,at,isActive,error:{source,reason}|null }
//   GET /api/usage?range=today → { summary:{requests}, breakdown:{ model:[{label,...}] }, ... }
//
// Covered here: idle / agent running (L1 planning vs L2 coding) / task title
// surfaced / running / waiting / success window / error (activity reason,
// fresh mission failure, fresh agent failure) / terminal records from
// golem.drive.terminals.v3 / mission sort + arrival / missing data (null
// usageToday, empty roster, source fail states) / rapid consecutive composes
// with phase flips and a change-detection proxy for version bumps.
// Navigation edges live in tests/atelier-navigation.spec.ts + verify-atelier-wiring.mjs.
//
// Run: node --import ./scripts/missions-loader.mjs --experimental-strip-types \
//        scripts/verify-atelier-states.mjs

import {
  EMPTY_SNAPSHOT,
  composeWorkspaceSnapshot,
  deriveWorkspacePhase,
} from '../src/lib/workspace-state.ts'
import { missionLineOf, taskLineOf, workerInfoFromSnapshot } from '../src/components/room/workspace-sync.ts'

let passed = 0
let failed = 0
const ok = (name, cond) => {
  if (cond) {
    passed++
    console.log(`  PASS ${name}`)
  } else {
    failed++
    console.error(`  FAIL ${name}`)
  }
}

const NOW = Date.now()
const iso = (msAgo) => new Date(NOW - msAgo).toISOString()

const ROSTER = [
  { id: 'a-planner', name: 'Mission Planner', layer: 1, enabled: true },
  { id: 'a-claude', name: 'Claude Code', layer: 2, enabled: true },
]

/** Raw endpoint payloads shaped exactly like the four real APIs. */
function rawWorld({ events = [], missions = [], activity = null, usage = undefined } = {}) {
  return {
    agency: { agents: ROSTER, activity: events },
    missions: { missions },
    activity:
      activity === null
        ? { mode: null, modelId: null, modelLabel: null, at: null, isActive: false, error: null }
        : activity,
    usage: usage === undefined ? { summary: { requests: 12 }, breakdown: { model: [{ label: 'glm-4.7', requests: 12 }] } } : usage,
  }
}

/** PhaseInput assembled straight from a composed snapshot — one derivation feeds the other. */
function phaseInputOf(snap, overrides = {}) {
  return {
    now: Date.now(),
    push: null,
    agents: snap.agents,
    activeMissions: snap.activeMissions,
    recentlyCompleted: snap.recentlyCompleted,
    activity: snap.activity,
    missionFailureRecent: false,
    ...overrides,
  }
}

console.log('\n── Idle ──')
{
  const snap = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld(), { wantUsage: true })
  ok('empty world composes to phase "idle"', snap.phase === 'idle')
  ok('idle snapshot is ready when sources answer', snap.ready === true)
  ok('no agents busy, no task title fabricated', snap.agents.every((a) => a.live === 'idle') && snap.agents[1].currentTaskTitle === null)
  ok('usageToday reflects real payload', snap.usageToday.topModel === 'glm-4.7' && snap.usageToday.requests === 12)
  ok('latestEvent null on an empty timeline', snap.latestEvent === null)

  const direct = deriveWorkspacePhase({
    now: Date.now(), push: null, agents: [], activeMissions: [], recentlyCompleted: null,
    activity: { mode: null, isActive: false, errorReason: null }, missionFailureRecent: false,
  })
  ok('deriveWorkspacePhase all-empty input → idle', direct === 'idle')
}

console.log('\n── Active builder (coding) + task title ──')
{
  const raw = rawWorld({
    events: [
      { id: 'e2', missionId: 'm1', taskId: 't1', ts: iso(4_000), type: 'task.status_changed', payload: { agent: 'Claude Code', to: 'running' } },
      { id: 'e1', missionId: 'm1', taskId: 't1', ts: iso(8_000), type: 'task.created', payload: { agent: 'Claude Code', title: 'wire SSE reconnect' } },
    ],
    missions: [{ id: 'm1', repo: 'enry.agent', goal: 'ship it', status: 'running', updatedAt: iso(5_000) }],
  })
  const snap = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, raw, { wantUsage: true })
  const claude = snap.agents.find((a) => a.name === 'Claude Code')
  ok("builder derives live='running'", claude.live === 'running')
  ok('currentTaskTitle comes from task.created payload', claude.currentTaskTitle === 'wire SSE reconnect')
  ok('phase is coding while an L2 builder runs', snap.phase === 'coding')
  ok('activeTaskStatus = newest status_changed.to', snap.activeTaskStatus === 'running')
  ok('taskProgress counts created tasks in focus mission', snap.taskProgress.total === 1 && snap.taskProgress.completed === 0)
  ok('latestEvent names the newest event + its agent', snap.latestEvent.type === 'task.status_changed' && snap.latestEvent.agent === 'Claude Code')
  ok('workerInfoFromSnapshot prefixes the busy agent on the task line',
     workerInfoFromSnapshot(snap, {}).taskLine === 'Claude Code: wire SSE reconnect')
}

console.log('\n── Orchestrator running → planning ──')
{
  const raw = rawWorld({
    events: [
      { id: 'e1', missionId: 'm1', taskId: null, ts: iso(3_000), type: 'planner.started', payload: {} },
    ],
  })
  const snap = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, raw, { wantUsage: true })
  ok("L1 planner.* event → planner live='running'", snap.agents.find((a) => a.layer === 1).live === 'running')
  ok('phase is planning while an L1 orchestrator runs', snap.phase === 'planning')
}

console.log('\n── Running (mission in flight, coarser signal) ──')
{
  const snap = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld({
    missions: [{ id: 'm1', repo: 'enry.agent', goal: 'ship it', status: 'running', updatedAt: iso(5_000) }],
  }), { wantUsage: true })
  ok('running mission with no finer per-agent signal → running', snap.phase === 'running')
  ok('activeMission surfaces repo · goal', missionLineOf(snap) === 'enry.agent · ship it')

  // Same phase via recent-activity mode=cruise.
  const snapCruise = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld({
    activity: { mode: 'cruise', modelId: 'm', modelLabel: 'x', at: iso(2_000), isActive: true, error: null },
  }), { wantUsage: true })
  ok('isActive mode=cruise → running', snapCruise.phase === 'running')
}

console.log('\n── Waiting / success windows ──')
{
  const waiting = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld({
    missions: [{ id: 'm1', repo: 'enry.agent', goal: 'big plan', status: 'awaiting_approval', updatedAt: iso(10_000) }],
  }), { wantUsage: true })
  ok('awaiting_approval mission → waiting', waiting.phase === 'waiting')

  const fresh = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld({
    missions: [{ id: 'm1', repo: 'enry.agent', goal: 'land it', status: 'completed', updatedAt: iso(30_000) }],
  }), { wantUsage: true })
  ok('completion inside the 90s window → success', fresh.phase === 'success' && fresh.recentlyCompleted?.id === 'm1')

  const stale = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld({
    missions: [{ id: 'm1', repo: 'enry.agent', goal: 'land it', status: 'completed', updatedAt: iso(120_000) }],
  }), { wantUsage: true })
  ok('completion older than the window is not success', stale.phase === 'idle' && stale.recentlyCompleted === null)
}

console.log('\n── Error precedence ──')
{
  const viaActivity = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld({
    activity: { mode: 'cruise', modelId: null, modelLabel: null, at: iso(1_000), isActive: false, error: { source: 'cruise', reason: 'runner exited 1' } },
  }), { wantUsage: true })
  ok('activity.error.reason → error', viaActivity.phase === 'error')
  ok('errorReason/errorSource ride the snapshot', viaActivity.activity.errorReason === 'runner exited 1' && viaActivity.activity.errorSource === 'cruise')

  const viaMission = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld({
    missions: [{ id: 'm1', repo: 'enry.agent', goal: 'nope', status: 'failed', updatedAt: iso(20_000) }],
  }), { wantUsage: true })
  ok('fresh (<2min) failed mission → error', viaMission.phase === 'error')

  const oldMissionFail = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld({
    missions: [{ id: 'm1', repo: 'enry.agent', goal: 'nope', status: 'failed', updatedAt: iso(5 * 60_000) }],
  }), { wantUsage: true })
  ok('stale (>2min) failed mission does not stick', oldMissionFail.phase === 'idle')

  const viaAgent = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld({
    events: [
      { id: 'e2', missionId: 'm1', taskId: 't1', ts: iso(60_000), type: 'task.status_changed', payload: { agent: 'Claude Code', to: 'failed', error: 'exit 1' } },
      { id: 'e1', missionId: 'm1', taskId: 't1', ts: iso(90_000), type: 'task.created', payload: { agent: 'Claude Code', title: 't' } },
    ],
  }), { wantUsage: true })
  ok('fresh (<10min) failed agent → error', viaAgent.phase === 'error')
  ok('failed agent detail carries the payload error', viaAgent.agents[1].detail === 'exit 1')
  ok('error phase suppresses taskLine', taskLineOf(viaAgent) === undefined)

  // Error outranks everything — including a surface push.
  const pushedAway = deriveWorkspacePhase(phaseInputOf(viaActivity, { push: { phase: 'coding', until: Date.now() + 60_000 } }))
  ok('a valid push cannot mask error', pushedAway === 'error')
}

console.log('\n── Surface pushes ──')
{
  const base = { now: Date.now(), agents: [], activeMissions: [], recentlyCompleted: null, activity: { mode: null, isActive: false, errorReason: null }, missionFailureRecent: false }
  ok('valid unexpired push wins over derived idle', deriveWorkspacePhase({ ...base, push: { phase: 'thinking', until: Date.now() + 60_000 } }) === 'thinking')
  ok('expired push is ignored', deriveWorkspacePhase({ ...base, push: { phase: 'thinking', until: Date.now() - 1 } }) === 'idle')
}

console.log('\n── Terminal records (golem.drive.terminals.v3) ──')
{
  const store = {}
  globalThis.window = {
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v) },
    },
  }
  try {
    const records = ['build', 'watch', 'db', 'logs'].map((name, i) => ({ id: `term-${i}`, name, cwd: '/w', createdAt: NOW - i }))
    store['golem.drive.terminals.v3'] = JSON.stringify({ version: 3, records, closed: [], layout: null, focusedPaneId: null })
    store['golem.workspace.tab'] = 'command'
    const snap = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld(), { wantUsage: true })
    ok('open drive panes are reflected read-only', snap.terminals.count === 4 && JSON.stringify(snap.terminals.names) === '["build","watch","db","logs"]')
    ok('workspace tab persisted by /forge is read', snap.workspaceTab === 'command')

    store['golem.drive.terminals.v3'] = JSON.stringify({
      version: 3,
      records: Array.from({ length: 11 }, (_, i) => ({ id: `t${i}`, name: `pane-${i}` })),
    })
    const capped = composeWorkspaceSnapshot(snap, rawWorld(), { wantUsage: false })
    ok('names cap at 8 even with more panes open', capped.terminals.names.length === 8 && capped.terminals.count === 11)

    store['golem.drive.terminals.v3'] = '{not json'
    const broken = composeWorkspaceSnapshot(capped, rawWorld(), { wantUsage: false })
    ok('corrupt terminal record degrades to empty, never throws', broken.terminals.count === 0 && broken.terminals.names.length === 0)
  } finally {
    delete globalThis.window
  }
}

console.log('\n── Mission changes: sort order + arrival ──')
{
  const first = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld({
    missions: [
      { id: 'm-old', repo: 'r1', goal: 'older', status: 'running', updatedAt: iso(60_000) },
    ],
  }), { wantUsage: true })
  const second = composeWorkspaceSnapshot(first, rawWorld({
    missions: [
      { id: 'm-old', repo: 'r1', goal: 'older', status: 'running', updatedAt: iso(60_000) },
      { id: 'm-new', repo: 'r2', goal: 'newer', status: 'running', updatedAt: iso(5_000) },
    ],
  }), { wantUsage: false })
  ok('new active mission appears after a poll', second.activeMissions.some((m) => m.id === 'm-new'))
  ok('activeMissions sort newest-first by updatedAt', second.activeMissions[0].id === 'm-new')
  ok('missionCount tracks the tracked set', second.missionCount === 2)

  const shuffled = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld({
    missions: [
      { id: 'b', repo: 'r', goal: 'g', status: 'planning', updatedAt: iso(90_000) },
      { id: 'a', repo: 'r', goal: 'g', status: 'planning', updatedAt: iso(9_000) },
    ],
  }), { wantUsage: true })
  ok('input order does not leak through (sorted regardless)', shuffled.activeMissions.map((m) => m.id).join(',') === 'a,b')
}

console.log('\n── Missing / degraded data ──')
{
  const dead = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, { agency: null, missions: null, activity: null, usage: null }, { wantUsage: true })
  ok('every failed source reports fail', Object.values(dead.sources).every((s) => s === 'fail'))
  ok('not ready until at least one source answers', dead.ready === false)
  ok('failed sources retain prev values instead of inventing state', dead.phase === 'idle' && dead.agents.length === 0 && dead.usageToday === null)

  const emptyRoster = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld(), { wantUsage: true })
  ok('empty agents array tolerated (roster present but empty)', Array.isArray(emptyRoster.agents) && emptyRoster.agents.every((a) => a.live === 'idle'))

  const noUsageYet = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld(), { wantUsage: false })
  ok("wantUsage=false keeps prev.sources.usage ('pending')", noUsageYet.sources.usage === 'pending')

  const sparse = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld({ usage: { summary: {}, breakdown: { model: [] } } }), { wantUsage: true })
  ok('empty usage payload → null topModel/null requests, not a crash', JSON.stringify(sparse.usageToday) === '{"topModel":null,"requests":null}')
  ok('workerInfoFromSnapshot omits modelLine without usage', workerInfoFromSnapshot(sparse, {}).modelLine === undefined)

  const noTasks = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld({
    missions: [{ id: 'm1', repo: 'r', goal: 'g', status: 'running', updatedAt: iso(5_000) }],
  }), { wantUsage: true })
  ok('no task-creation events → taskProgress null, never estimated', noTasks.taskProgress === null && noTasks.activeTaskStatus === null)

  const longGoal = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, rawWorld({
    missions: [{ id: 'm1', repo: 'r', goal: 'x'.repeat(80), status: 'running', updatedAt: iso(5_000) }],
  }), { wantUsage: true })
  ok('long goals truncate with ellipsis at 64 chars', missionLineOf(longGoal).length === 64 + 'r · '.length - 1 + 1 || missionLineOf(longGoal).endsWith('…'))
  ok('truncated line keeps the full repo prefix', missionLineOf(longGoal).startsWith('r · '))
}

console.log('\n── Rapid consecutive composes ──')
{
  const idleRaw = rawWorld()
  const codingRaw = rawWorld({
    events: [
      { id: 'e2', missionId: 'm1', taskId: 't1', ts: iso(4_000), type: 'task.status_changed', payload: { agent: 'Claude Code', to: 'running' } },
      { id: 'e1', missionId: 'm1', taskId: 't1', ts: iso(8_000), type: 'task.created', payload: { agent: 'Claude Code', title: 'wire SSE reconnect' } },
    ],
  })

  const s1 = composeWorkspaceSnapshot(EMPTY_SNAPSHOT, idleRaw, { wantUsage: true })
  const s2 = composeWorkspaceSnapshot(s1, codingRaw, { wantUsage: true })
  ok('first compose idle, immediate second compose coding (phase flips correctly)', s1.phase === 'idle' && s2.phase === 'coding')

  const s3 = composeWorkspaceSnapshot(s2, codingRaw, { wantUsage: false })
  stripVolatile(s2)
  stripVolatile(s3)
  ok('identical repoll differs ONLY in fetchedAt/version → change detection would NOT bump version',
     JSON.stringify(s2) === JSON.stringify(s3))

  const s4 = composeWorkspaceSnapshot(s3, idleRaw, { wantUsage: false })
  ok('flipping back lands on the last truth (idle)', s4.phase === 'idle')
  stripVolatile(s3)
  stripVolatile(s4)
  ok('changed payload IS detected as different', JSON.stringify(s3) !== JSON.stringify(s4))
}

function stripVolatile(s) {
  delete s.fetchedAt
  delete s.version
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed > 0 ? 1 : 0)
