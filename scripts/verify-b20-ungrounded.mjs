// B-20 verification — the ungrounded-plan rendering, tested against the real
// extracted module (src/lib/missions/event-describe.ts) with the exact payload
// from the live incident in BUGS.md, plus a healthy/grounded control.
//
// Run:
//   node --import ./scripts/missions-loader.mjs --experimental-strip-types \
//        ./scripts/tmp-b20-verify.mjs

import { describeMissionEvent, planningGroundingWarning } from '../src/lib/missions/event-describe.ts'

const ok = (m) => console.log(`  ✓ ${m}`)
const event = (payload) => ({ id: 'x', missionId: 'm', taskId: null, type: 'planner.context', payload, ts: '2026-08-23T00:00:00Z' })

// The exact degraded payload the bot observed live (BUGS.md B-20): a timed-out
// repo-context fetch, chars:0, no manifest — an ungrounded plan.
const DEGRADED = { chars: 0, manifestFile: null, truncated: false, warning: 'repo context unavailable: timed out' }
// A grounded plan: manifest read, no warning.
const GROUNDED = { chars: 1284, manifestFile: 'package.json', truncated: false, warning: null }

// ── Feed line must be honest, never success-shaped ──
const degradedLine = describeMissionEvent(event(DEGRADED))
const groundedLine = describeMissionEvent(event(GROUNDED))
console.log('degraded feed line:', JSON.stringify(degradedLine))
console.log('grounded feed line:', JSON.stringify(groundedLine))

if (!degradedLine || !/WITHOUT repo context/.test(degradedLine)) {
  console.error('FAIL: degraded plan still renders like a success')
  process.exit(1)
}
if (/read repo context \(no manifest\)/.test(degradedLine)) {
  console.error('FAIL: degraded plan still reads as "read repo context"')
  process.exit(1)
}
if (!groundedLine || /WITHOUT repo context/.test(groundedLine)) {
  console.error('FAIL: grounded plan mislabeled as ungrounded')
  process.exit(1)
}
ok('degraded plan renders as "planned WITHOUT repo context — <reason>"; grounded plan is unmarked')

// ── Feed-row warning tone (what the UI keys off) ──
if (!degradedLine.startsWith('planned WITHOUT')) {
  console.error('FAIL: degraded line lacks the warning-tone prefix')
  process.exit(1)
}
ok('degraded line carries the warning-tone prefix the feed colors on')

// ── Persistent banner derivation ──
const warn = planningGroundingWarning([event(DEGRADED)])
const warnHealthy = planningGroundingWarning([event(GROUNDED)])
if (warn !== DEGRADED.warning) {
  console.error(`FAIL: expected banner reason "${DEGRADED.warning}", got ${JSON.stringify(warn)}`)
  process.exit(1)
}
if (warnHealthy !== null) {
  console.error('FAIL: grounded mission should have no banner')
  process.exit(1)
}
ok(`banner derives reason verbatim: "${warn}" (and none for a grounded mission)`)

console.log('\n✓ B-20 — a degraded plan is now visibly marked in both the feed and the banner\n')
process.exit(0)
