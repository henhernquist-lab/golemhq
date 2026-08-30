// Real-planner-run verification for the 3 new OpenRouter free-tier models.
//
// A liveness ping is not proof a model can plan — nim.ts's own DEFAULT_MODEL_ID
// comment documents exactly this: nvidia/llama-3.3-nemotron-super-49b-v1.5
// answered 3/3 pings at ~790ms and then failed 3/3 at planning a four-task
// graph. This script runs the SAME qualifying method: real planMission() calls
// against real missions, not a chat completion.
//
// Run:
//   node --import ./scripts/missions-loader.mjs --experimental-strip-types \
//        ./scripts/verify-openrouter-models.mjs
//
// KEEP=1 leaves the missions behind for inspection.

import './load-env.mjs'

const { createMission, listTasks } = await import('../src/lib/missions/store.ts')
const { planMission } = await import('../src/lib/missions/planner.ts')

const MODELS = [
  'z-ai/glm-5.2:free',
  'poolside/laguna-xs-2.1:free',
  'inclusionai/ling-3.0-flash-fin:free',
]
const RUNS_PER_MODEL = 3
const GOAL = 'Add a health-check endpoint at /api/ping that returns {"ok":true} with a 200 status.'

const missionIds = []
const results = {}

try {
  for (const modelId of MODELS) {
    results[modelId] = []
    console.log(`\n=== ${modelId} ===`)
    for (let i = 1; i <= RUNS_PER_MODEL; i++) {
      const mission = await createMission(`golem/openrouter-verify-${modelId}-${Date.now()}-${i}`, GOAL, null)
      missionIds.push(mission.id)
      const started = Date.now()
      try {
        await planMission(mission.id, { modelId })
        const tasks = await listTasks(mission.id)
        const durationMs = Date.now() - started
        results[modelId].push({ ok: true, durationMs, taskCount: tasks.length })
        console.log(`  run ${i}: ✓ ${durationMs}ms, ${tasks.length} task(s) — "${tasks[0]?.title ?? '?'}"`)
      } catch (err) {
        const durationMs = Date.now() - started
        const message = err instanceof Error ? err.message : String(err)
        results[modelId].push({ ok: false, durationMs, error: message })
        console.log(`  run ${i}: ✗ ${durationMs}ms — ${message.slice(0, 200)}`)
      }
    }
  }
} finally {
  if (!process.env.KEEP) {
    const { supabase } = await import('../src/lib/supabase.ts')
    for (const id of missionIds) {
      await supabase.from('missions').delete().eq('id', id)
    }
    console.log(`\ncleaned up ${missionIds.length} mission(s) — set KEEP=1 to keep them`)
  } else {
    console.log(`\nkept ${missionIds.length} mission(s): ${missionIds.join(', ')}`)
  }
}

console.log('\n=== SUMMARY ===')
let anyFail = false
for (const modelId of MODELS) {
  const rs = results[modelId]
  const passed = rs.filter((r) => r.ok).length
  const verdict = passed === RUNS_PER_MODEL ? 'LIVE' : passed > 0 ? 'FLAKY' : 'DEAD'
  if (verdict !== 'LIVE') anyFail = true
  console.log(`  ${verdict.padEnd(6)} ${modelId}  ${passed}/${RUNS_PER_MODEL} real planMission runs`)
}

process.exit(anyFail ? 1 : 0)
