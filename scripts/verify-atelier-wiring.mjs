// Verifies the Atelier's static wiring — every mapping layer agrees with the
// objects it names. These are the bugs that only show up as a character
// walking to a station that does not exist, or a chip with no color:
//
//   phaseToRoomEvent   → every phase maps into EVENT_ACTIVITY_MAP
//   EVENT_ACTIVITY_MAP → every station id exists in STATIONS
//   STATE_UI           → every visual state has chip colors
//   SURFACE_ENTRY_EVENTS → every ?from= key resolves both its events
//   ACTION_ROUTES      → every href is a real /forge destination shape
//   atelier-display    → adapter derives a sane empty state
//
// Run: node --import ./scripts/missions-loader.mjs --experimental-strip-types \
//        scripts/verify-atelier-wiring.mjs

import { phaseToRoomEvent } from '../src/components/room/workspace-sync.ts'
import { EVENT_ACTIVITY_MAP, STATIONS, STATE_UI, SURFACE_ENTRY_EVENTS } from '../src/components/room/constants.ts'
import { ACTION_ROUTES } from '../src/components/room/navigation.ts'
import { deriveAtelierDisplay } from '../src/components/room/atelier-display.ts'
import { EMPTY_SNAPSHOT } from '../src/lib/workspace-state.ts'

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

const PHASES = ['idle', 'thinking', 'planning', 'coding', 'running', 'waiting', 'success', 'error']

console.log('\n── Phase pipeline ──')
for (const p of PHASES) {
  const ev = phaseToRoomEvent(p)
  ok(`phase "${p}" maps to an event (${ev})`, typeof ev === 'string' && ev.length > 0)
  ok(`  event ${ev} exists in EVENT_ACTIVITY_MAP`, !!EVENT_ACTIVITY_MAP[ev])
}

console.log('\n── Stations ──')
const stationIds = new Set(STATIONS.map((s) => s.id))
for (const [ev, m] of Object.entries(EVENT_ACTIVITY_MAP)) {
  if (!m.station) continue
  ok(`${ev} → station "${m.station}" exists`, stationIds.has(m.station))
}
ok('STATIONS non-empty', STATIONS.length > 0)

console.log('\n── Chip UI ──')
for (const p of PHASES) {
  ok(`STATE_UI["${p}"] has dot + text`, !!STATE_UI[p]?.dot && !!STATE_UI[p]?.text)
}

console.log('\n── Entry context (?from=…) ──')
for (const [key, entry] of Object.entries(SURFACE_ENTRY_EVENTS)) {
  ok(`from="${key}" working event ${entry.working} is known`, !!EVENT_ACTIVITY_MAP[entry.working])
  ok(`from="${key}" idle event ${entry.idle} is known`, !!EVENT_ACTIVITY_MAP[entry.idle])
}
// The surfaces navigation links OUT to must be able to hand context back IN.
for (const action of ['OPEN_COMMAND', 'OPEN_FORGE', 'OPEN_MISSIONS', 'OPEN_AGENCY']) {
  const tab = new URL(ACTION_ROUTES[action].href, 'https://x').searchParams.get('tab') ?? 'forge'
  ok(`route ${action} tab "${tab}" has a return-trip key`, !!SURFACE_ENTRY_EVENTS[tab])
}

console.log('\n── Route table ──')
for (const [action, route] of Object.entries(ACTION_ROUTES)) {
  const u = new URL(route.href, 'https://x')
  const tab = u.searchParams.get('tab') ?? 'forge'
  ok(`${action} → ${u.pathname}?tab=${tab} is a forge destination`, u.pathname === '/forge' && ['command', 'missions', 'agency', 'forge'].includes(tab))
}

console.log('\n── Adapter empty posture ──')
{
  const d = deriveAtelierDisplay(EMPTY_SNAPSHOT)
  ok('empty display: not ready, nothing fabricated', !d.ready && d.agent === null && d.task === null && d.error === null && d.degraded === false)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed > 0 ? 1 : 0)
