// Is every model in the registry actually callable, right now?
//
// This exists because six of seven registry models were dead for two days and
// the only symptom anyone saw was "mission planning is flaky". z-ai/glm-5.2 —
// the DEFAULT_MODEL_ID — reached end of life on NVIDIA NIM on 2026-08-21 and
// every planMission call failed with an empty error string. A model going away
// is a normal event; it silently manifesting as flakiness is not.
//
// Liveness is probed through getChatModel(), the same factory the chat and
// planner routes call. That is deliberate and load-bearing: a probe with its
// own idea of a model's endpoint is free to be wrong about it, and was —
// GLM 5.2 was declared dead off a 401 from api.z.ai, a host it has never
// routed through. Same lesson as scripts/load-env.mjs.
//
// Run:
//   node --import ./scripts/missions-loader.mjs --experimental-strip-types \
//        ./scripts/verify-models.mjs
//   pnpm verify:models
//
// Flags:
//   --catalog   also list what each provider currently serves (finds
//               replacements for a retired model — real endpoint data, not
//               training-data guesses)
//   --json      machine-readable output
//
// Exit code is 1 when any model the registry still offers is unreachable, so
// this can gate a deploy.
//
// ─── What LIVE here does and does not mean ────────────────────────────
// It means the model answered an 8-token prompt. It does NOT mean the model
// can do real work, and the difference is not academic:
// nvidia/llama-3.3-nemotron-super-49b-v1.5 answered 3/3 here at ~790ms and
// then failed 3/3 at planning a four-task graph, timing out every time. A
// model can be reachable and still be unable to emit a long structured
// response inside the caller's budget.
//
// So LIVE is a floor, not a qualification. Anything being considered for
// DEFAULT_MODEL_ID has to be measured on the actual workload — see the
// planner bake-off referenced next to DEFAULT_MODEL_ID in src/lib/nim.ts.

import './load-env.mjs'

const { generateText } = await import('ai')
const nim = await import('../src/lib/nim.ts')
const { MODEL_LIST, getChatModel, getModelMeta, isModelConfigured, providerTargetFor, DEFAULT_MODEL_ID } = nim

const wantCatalog = process.argv.includes('--catalog')
const asJson = process.argv.includes('--json')
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS ?? 30_000)

/** Pull a real status code and provider message out of whatever the SDK threw. */
function explain(err) {
  const status =
    err?.statusCode ?? err?.status ?? err?.response?.status ?? err?.cause?.statusCode ?? null
  const raw =
    err?.responseBody ?? err?.data ?? err?.cause?.responseBody ?? err?.message ?? String(err)
  let detail = typeof raw === 'string' ? raw : JSON.stringify(raw)
  try {
    const parsed = JSON.parse(detail)
    detail = parsed?.error?.message ?? parsed?.detail ?? parsed?.message ?? detail
  } catch {
    /* not JSON — the raw text is the best available message */
  }
  return { status, detail: String(detail).replace(/\s+/g, ' ').trim().slice(0, 160) }
}

async function probe(meta) {
  const row = {
    id: meta.id,
    label: meta.label,
    company: meta.company,
    isDefault: meta.id === DEFAULT_MODEL_ID,
    retired: meta.retired ?? null,
    configured: isModelConfigured(meta.id),
  }
  if (!row.configured) {
    return { ...row, state: 'NOKEY', status: null, detail: 'no provider key configured' }
  }
  const started = Date.now()
  try {
    const res = await generateText({
      model: getChatModel(meta.id),
      prompt: 'Reply with the single word: ok',
      maxOutputTokens: 8,
      abortSignal: AbortSignal.timeout(TIMEOUT_MS),
    })
    return {
      ...row,
      state: 'LIVE',
      status: 200,
      ms: Date.now() - started,
      detail: (res.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 40),
    }
  } catch (err) {
    const { status, detail } = explain(err)
    // 410/404 = the provider removed it. 401/403 = the key is not good for it.
    // Anything else (timeout, 429, 5xx) is a transient condition, and calling
    // it "dead" is how a rate limit becomes a wrong retirement.
    const state = status === 410 || status === 404 ? 'RETIRED' : status === 401 || status === 403 ? 'UNAUTHORIZED' : 'ERROR'
    return { ...row, state, status, ms: Date.now() - started, detail }
  }
}

// Key-shape warnings first: when a key is the wrong KIND of credential, every
// model on that provider 401s, and the prefix says why in one line.
const { checkKeyFormats, formatKeyWarnings } = await import('../src/lib/model-key-format.ts')
const keyWarnings = formatKeyWarnings(checkKeyFormats())

const results = []
for (const meta of MODEL_LIST) results.push(await probe(meta))

// ─── Provider catalogs — what could replace a dead model ───────────────
const catalogs = []
if (wantCatalog) {
  const seen = new Map()
  for (const meta of MODEL_LIST) {
    const t = providerTargetFor(meta.id)
    if (!t?.apiKey || seen.has(t.baseURL)) continue
    seen.set(t.baseURL, true)
    try {
      const res = await fetch(`${t.baseURL.replace(/\/$/, '')}/models`, {
        headers: { Authorization: `Bearer ${t.apiKey}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      const body = await res.text()
      let ids = []
      try {
        ids = (JSON.parse(body).data ?? []).map((m) => m.id).filter(Boolean).sort()
      } catch { /* non-JSON catalog */ }
      catalogs.push({ baseURL: t.baseURL, ok: res.ok, status: res.status, count: ids.length, ids, raw: ids.length ? null : body.slice(0, 200) })
    } catch (e) {
      catalogs.push({ baseURL: t.baseURL, ok: false, status: null, count: 0, ids: [], raw: String(e?.message ?? e).slice(0, 200) })
    }
  }
}

if (asJson) {
  console.log(JSON.stringify({ defaultModelId: DEFAULT_MODEL_ID, keyWarnings, results, catalogs }, null, 2))
} else {
  const MARK = { LIVE: '✓', RETIRED: '✗', UNAUTHORIZED: '✗', ERROR: '!', NOKEY: '-' }
  for (const line of keyWarnings) console.log(`  ⚠ ${line}`)
  console.log(`\nDEFAULT_MODEL_ID = ${DEFAULT_MODEL_ID}`)
  console.log(`\n  ST  STATE         MODEL                              HTTP  DETAIL`)
  for (const r of results) {
    const flag = `${r.isDefault ? '*' : ' '}${r.retired ? 'R' : ' '}`
    console.log(
      `  ${flag}  ${MARK[r.state]} ${r.state.padEnd(12)} ${r.id.padEnd(34)} ${String(r.status ?? '—').padEnd(5)} ${r.detail}`,
    )
  }
  console.log(`\n  * = DEFAULT_MODEL_ID   R = marked retired in the registry`)
  const live = results.filter((r) => r.state === 'LIVE')
  console.log(`\n  ${live.length} live / ${results.length} in the registry`)

  const offered = results.filter((r) => !r.retired && r.state !== 'LIVE')
  if (offered.length) {
    console.log(`\n  ⚠ ${offered.length} model(s) the registry still OFFERS but cannot be called:`)
    for (const r of offered) console.log(`      ${r.id} — ${r.state} ${r.status ?? ''} ${r.detail}`)
    console.log('    Mark these `retired` in MODEL_LIST so pickers stop offering them.')
  }
  const wrong = results.filter((r) => r.retired && r.state === 'LIVE')
  if (wrong.length) {
    console.log(`\n  ⚠ ${wrong.length} model(s) marked retired but answering — un-retire them:`)
    for (const r of wrong) console.log(`      ${r.id}`)
  }

  for (const c of catalogs) {
    console.log(`\nCATALOG ${c.baseURL}  ${c.ok ? `${c.count} models` : `HTTP ${c.status ?? 'ERR'}`}`)
    if (c.raw) console.log(`  ${c.raw}`)
    for (const id of c.ids.slice(0, 60)) console.log(`  ${id}`)
    if (c.ids.length > 60) console.log(`  … ${c.ids.length - 60} more`)
  }
}

const broken = results.filter((r) => !r.retired && r.state !== 'LIVE' && r.state !== 'NOKEY')
process.exit(broken.length > 0 ? 1 : 0)
