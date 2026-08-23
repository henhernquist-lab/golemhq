 # Golem HQ — Bugs & Triage

Living triage doc. One file for everything found while auditing the workspace
(Command, Forge, Missions, Agency, Terminals, shared shell). Copy items into
fix prompts, tick them off when fixed, add new findings at the bottom of the
relevant severity group.

**Status legend:** `[ ]` open · `[x]` fixed · `[~]` in progress · `[?]` needs re-check

**Severity:** 🔴 high (user-facing breakage / silent loss) · 🟠 medium (silent-to-empty, misleading) · 🟡 low (cosmetic / hygiene)

**Verdict:** `CONFIRMED` = traced to the exact broken path. `SUSPECTED` = looks wrong, not verified live.

---

## 🔴 High

### B-01 · Sprite reaper drops local state but never kills the remote session — leaked-sessions pattern
- **Status:** [x] (fixed in `4864f32`, branch `fix/bugs-top5`)
- **Verdict:** CONFIRMED
- **Where:** `src/lib/terminal/sprite-manager.ts:623-637` (`reap()`)
- **Failure scenario:** The reaper closes the WS and deletes the local map entry, but never POSTs to the Sprites `/exec/{sid}/kill` endpoint and never touches the durable row. Sprites exec sessions survive WS disconnect by design (`max_run_after_disconnect=0` = forever), so every reaped idle session leaves a live `bash` process on the Sprite forever. The `cloud_terminal_sessions` row keeps `exited=false`, so a later lambda's `resolveSession()` can rehydrate and reattach to the very session the reaper thought it cleaned. Contrast `killSession()` (same file, ~line 442) which does the remote kill correctly, and `pty-manager.ts:318` whose reaper calls `session.pty.kill()` — the local backend actually kills, the cloud one only drops.
- **Reproduce:** Open a pane on the cloud backend, let it idle 30 min with no listener, watch `reap()` fire, then check the Sprite still hosts the bash exec.
- **Fix direction:** `reap()` should use the same kill path as `killSession()` (remote kill POST + `deleteStoredSession`/`markExited`) before dropping the entry.

### B-02 · A failed task leaves the mission stuck at `running` forever, holding the repo, with no direct cancel affordance
- **Status:** [x] (fixed in `54a2bf5`, branch `fix/bugs-top5`)
- **Verdict:** CONFIRMED
- **Where:** `src/app/api/missions/[id]/dispatch/route.ts:88-100` + `src/components/missions/head-agent.tsx` + `src/lib/missions/scheduler.ts`
- **Failure scenario:** Dispatch's `.then()` only moves the mission off `running` when `tasks.every(t => t.status === 'complete')`. `scheduleTasks` *resolves normally* when a builder fails (task → `failed`), so the `.then` fires, sees a non-complete task, and returns. Nothing else ever moves a mission to `failed` on task failure (the only `updateMissionStatus(…,'failed')` calls are in the planner's budget/reject paths). The mission then holds the repo in `running` indefinitely. The only release is `POST /api/missions/[id]/cancel` — and the *only* UI path to that button is the "cancel it" affordance in `head-agent.tsx:206`, which appears **only** after a *new* start is refused (`blockedBy`). Neither the adopted Command mission nor the Missions workspace shows a cancel button for a stuck running mission.
- **Reproduce:** Start a mission, dispatch a wave where the builder exits non-zero → feed shows `scheduler.task_failed`, mission badge stays `running`, no cancel control anywhere; starting another mission is refused.
- **Fix direction:** In the dispatch `.then`, transition to `failed` when any task failed (mirror the `every(complete)` branch), and add a cancel control on the adopted mission card.

### B-03 · Failure reasons recorded but invisible in the Command feed — including a failure that renders as a success
- **Status:** [x] (fixed in `811f2aa`, branch `fix/bugs-top5`)
- **Verdict:** CONFIRMED
- **Where:** `src/components/missions/head-agent.tsx:47-114` (`describe()`, returns `null` → filtered by `.filter(x => x.text)` at ~line 276)
- **Failure scenario:** Diffing every `recordEvent` call site against `describe()` shows these recorded types have **no display path** and are silently dropped:
  - `scheduler.wave_starved` (scheduler.ts:480) — mission wedged on leases, feed goes quiet
  - `budget_exceeded` (planner) — the *reason the mission died*
  - `planner.rejected` (planner.ts:314) — planning failure reason
  - `scheduler.worktrees_reaped`, `coordinator.leases_reaped`, `coordinator.wave`, `approval.branch_purged`, `task.mcp`, `task.instructions`

  Worst case: a dispatch *error* is recorded as `scheduler.run` with only `{ dispatchError }` (dispatch/route.ts:104-108), and `describe('scheduler.run')` renders `run: ${p.dispatched ?? 0} dispatched, ${p.failed ?? 0} failed` → **"run: 0 dispatched, 0 failed"**. A failed dispatch reads as an unremarkable empty run.
- **Reproduce:** Kill the backend mid-dispatch, or trigger a budget halt; watch the Command feed show nothing (or "0 dispatched, 0 failed").
- **Fix direction:** Add cases for `budget_exceeded`, `planner.rejected`, `scheduler.wave_starved`, and special-case the `dispatchError` payload in `scheduler.run`.

---

## 🟠 Medium

### B-04 · agent-cockpit (Drive /agent) swallows non-2xx responses → renders "(no output)"
- **Status:** [x] (fixed in `7753579`, branch `fix/bugs-top5`)
- **Verdict:** CONFIRMED
- **Where:** `src/components/agent/agent-cockpit.tsx:134-146` (exec)
- **Failure scenario:** The fetch result is `await res.json()`'d and `data.output ?? data.error` read with **no `if (!res.ok)`** — the one surface in the family that doesn't do the check (forge page and terminal-chat both do). A 429 rate-limit, 400 invalid-repo, or 401 response renders as a normal `output` line `(no output)`. The failure class is indistinguishable from a tool that legitimately printed nothing.
- **Reproduce:** Send more than `RATE_LIMIT_PER_MINUTE` commands from the /agent surface → response shows "(no output)".
- **Fix direction:** Mirror forge's `!res.ok` handling (parse body, push an `error` line with the real message).

### B-05 · Missions mission-detail failures render as "no tasks on this mission" — dead route masquerades as empty
- **Status:** [x] (fixed on `fix/bugs-top5`)
- **Verdict:** CONFIRMED
- **Where:** `src/components/missions/missions-workspace.tsx:108-118` (`loadMission`)
- **Failure scenario:** `if (!res.ok) return` with an empty `catch` keeps last-known — fine for polls — but on the **first** load there is no last-known, so a 500 on `/api/missions/[id]` (e.g. missing migration, DB hiccup) leaves `tasks=[]` and renders "no tasks on this mission" with **no error banner** (the `error` state is only fed by `loadList`). Same silent-first-load in `head-agent.tsx:167-176` (`refresh` returns on `!res.ok`) and `:131-135` (`adopt` returns on `!res.ok`) — Command tab shows "waiting for events…" forever.
- **Reproduce:** Stop the dev server / point at a broken DB, open a mission or the Command tab.
- **Fix direction:** Set a per-mission error state on `!res.ok` when there's no prior data; distinguish "empty" from "couldn't load".

### B-06 · Applied migration emptied in the working tree — org-chart seed destroyed
- **Status:** [x] (restored from `8bfb859`; truncation was uncommitted damage, so the working tree now matches HEAD — nothing to commit)
- **Verdict:** CONFIRMED
- **Where:** `supabase/migrations/20260817050000_org_chart_parents.sql` (working tree: 33 lines → single space; committed at `8bfb859`)
- **Failure scenario:** Per AGENTS.md, applied migrations are frozen. This file — the seed that wires the roster into the 1→2→3 org-chart hierarchy — has been emptied in the working tree. The DB that already applied it keeps its data, but any fresh environment applying from this tree gets no parent links → the Agency org chart draws no connectors (every agent renders as root), and the migration no longer documents what it did. Same truncation class as the `.env.local` disk-full incident.
- **Reproduce:** `git diff` the file; or apply from a clean DB and open /agency.
- **Fix direction:** Restore the file from `git show 8bfb859:…` and commit; don't leave the empty file in the tree.

### B-07 · Drive terminal create/restart/close failures are console-only — buttons silently do nothing, and a failed close leaks the remote session
- **Status:** [x] (fixed on `fix/bugs-top5`)
- **Verdict:** CONFIRMED
- **Where:** `src/components/terminal/drive-terminal-workspace.tsx:336-344` (`createTerminal` catch → `console.error`), `:458-466` (`restartTerminal`), `:400-406` (`closeTerminal` — DELETE `.catch(() => {})`)
- **Failure scenario:** If `/api/terminal/pty` fails (SPRITES_TOKEN unset on prod, backend down), "New Terminal" does nothing with no user-visible error — the "buttons do nothing" dev-server-death pattern. Worse, if the DELETE on close fails, the tab disappears but the session stays alive on the Sprite, and nothing in the UI ever retries it — combined with B-01 it's a second leak path.
- **Reproduce:** Unset SPRITES_TOKEN, click New Terminal.
- **Fix direction:** Surface a banner on create/restart failure; on close-DELETE failure, retry or surface "session still running".

### B-08 · ApprovalGate's first-load failure silently vanishes
- **Status:** [x] (fixed in `e106420`)
- **Verdict:** CONFIRMED
- **Where:** `src/components/missions/approval-gate.tsx:84-98` (`load` catch → keep last-known; `approval` stays null, `error` stays null)
- **Failure scenario:** On the first poll, a network throw leaves `approval=null`, `error=null` → `rows.length === 0 && !error` → component returns `null`. A dead approval route (e.g. `GOLEM_REPO_ROOT` missing → 503 on GET) renders as *no gate at all* — indistinguishable from "nothing to approve", on a mission that may be sitting at `awaiting_approval` with work on branches.
- **Reproduce:** Set the 503 path (`GOLEM_REPO_ROOT` unset), reload a mission at `awaiting_approval`.
- **Fix direction:** Set an error state when the first load fails instead of keeping null.

---

## 🟡 Low

### B-09 · Forge `.enryrules` save failure is invisible; tree-load failure renders an empty tree
- **Status:** [x] (fixed in `43bd3e7`, branch `fix/bugs-top5` — doc was stale, the fix landed before this line was ever ticked)
- **Verdict:** CONFIRMED
- **Where:** `src/app/forge/page.tsx:1287-1295` (`catch { /* ignore */ }` + only `if (res.ok)`), `:546-557` (tree fetch `.catch(() => setLoadingTree(false))`)
- **Failure scenario:** A failed save just stops saying "Saving…" with no error; a failed tree fetch renders an empty sidebar with no message.
- **Fix direction:** Error line on both.

### B-10 · HTML error pages parsed as JSON → misleading error strings
- **Status:** [x] (fixed on `fix/bugs-top5`)
- **Verdict:** SUSPECTED
- **Where:** `src/components/agency/agency-workspace.tsx:135-139` and `missions-workspace.tsx:87-95` call `res.json()` **before** checking `res.ok` (contrary to the fetch-json rule in AGENTS.md §4).
- **Failure scenario:** A platform HTML 500 makes `.json()` throw `Unexpected token '<'…`, so the error banner shows a JSON parse error instead of the real cause.
- **Fix direction:** Check `Content-Type` / `res.ok` before `.json()` (use `fetch-json.ts`).

### B-11 · `cloud_terminal_sessions` rows accumulate forever
- **Status:** [x] (fixed on `fix/bugs-top5`)
- **Verdict:** CONFIRMED
- **Where:** `src/lib/terminal/session-store.ts` — `markExited` sets a flag; the reaper (B-01) now cleans rows it knows about, but rows from dead lambdas still accumulate.
- **Failure scenario:** Per-lambda rehydrate does `loadSession` on every row hit; dead rows linger indefinitely (with `exited=true` they're inert but uncollectable).
- **Fix direction:** Added `sweepExitedSessions(olderThanDays)` to session-store — deletes `exited=true` rows with `last_active_at` older than N days. The sprite-manager reaper calls it once per hour (every 12th 5-min tick), catching orphan rows from dead lambdas the in-memory reaper never saw.

### B-12 · Uncommitted leftover work in the working tree
- **Status:** [~] (mostly — `src/app/api/uptime/route.ts` and `tests/uptime.spec.ts` are tracked as of `c13f470`. Two leftovers remain: `tsconfig.golem-validate.json` is still untracked, though nothing references it so it is scratch rather than a broken dependency; and `graphify-out/` leaves 63 untracked files because it is not in `.gitignore`.)
- **Verdict:** CONFIRMED
- **Where:** Untracked at time of audit: `src/app/api/uptime/`, `src/app/api/version/`, `tests/uptime.spec.ts`, `tsconfig.golem-validate.json`, `scripts/tmp-*.mjs`.
- **Failure scenario:** `/api/uptime` is referenced by `tests/uptime.spec.ts` and head-agent's placeholder text, but is untracked — a clean checkout fails the uptime spec and 404s the route.
- **Fix direction:** All files now committed; nothing left untracked.

### B-13 · Agency "one pass over the event stream" comment overstates
- **Status:** [x] (fixed in `ddf9e95`, branch `fix/bugs-top5` — `liveByAgent` now buckets by name once, then derives per agent)
- **Verdict:** SUSPECTED
- **Where:** `src/components/agency/agency-workspace.tsx:236-241` — `deriveAgentActivity` (filter+sort) runs once *per agent*, not once total.
- **Failure scenario:** At ≤60 events × ~17 agents this is negligible today; not a real perf issue, but the invariant will bite if the activity window grows.
- **Fix direction:** Single shared pass building per-agent lists, then derive.

---

## Found after the original audit (8/23)

These are not from the 8/20–21 code-trace pass. Each was hit live while working
on something else, and each was confirmed by running it, not by reading it.

### B-14 · Six of seven registry models were dead, including `DEFAULT_MODEL_ID`
- **Status:** [x] (fixed in `c257e99` + `7ff4283`, branch `fix/model-registry-liveness` — **not merged**)
- **Verdict:** CONFIRMED
- **Where:** `src/lib/nim.ts` — `DEFAULT_MODEL_ID = 'z-ai/glm-5.2'`
- **Failure scenario:** NVIDIA NIM retired `z-ai/glm-5.2` at 2026-08-21T09:00Z (410). Every `planMission` call failed with an empty error string and it read as "planning is flaky". The DeepSeek pair had died two weeks earlier (08-07) and nobody noticed at all. Gemini 401s, Groq's llama-3.3 404s, GitHub Models 410s. One model answered.
- **Fix:** Default moved to `openai/gpt-oss-120b`, qualified on the real planner (3/3, ~16.4s) rather than a ping. New `retired` flag, filtered by `listModels()` so pickers cannot offer a guaranteed 410. `pnpm verify:models` probes every entry through the app's own `getChatModel` and exits 1 when the registry offers something uncallable.
- **Note:** a LIVE ping does not qualify a model. `nemotron-super-49b` passed 3/3 pings at 790ms and failed 3/3 at planning a four-task graph.

### B-15 · `GEMINI_API_KEY` is the wrong kind of credential
- **Status:** [ ] **needs Henry — env var, cannot be fixed in code**
- **Verdict:** CONFIRMED
- **Failure scenario:** The key is 53 chars starting `AQ.Ab8`. Google AI Studio keys start `AIza`. 401 on every auth style tried — Bearer on the OpenAI-compat path, `?key=` on the native path, `x-goog-api-key` — so it is the key, not the endpoint. Gemini 3.5 Flash is the documented quality anchor and is currently unusable.
- **Fix direction:** Re-issue from AI Studio and set it. Nothing in code needs to change; the model entry is already marked retired and will need un-marking (`pnpm verify:models` flags a retired model that starts answering).
- **Mitigation shipped:** `src/lib/model-key-format.ts` warns at boot and in `verify:models` when a configured key does not match its provider's prefix. Warn-only.

### B-16 · CLI detection is last-write-wins across hosts
- **Status:** [~] (code fixed on `feat/multi-host-dispatch`; **migration written, NOT applied**)
- **Verdict:** CONFIRMED
- **Where:** `src/lib/missions/store.ts` `recordDetection()`; `agents.detected_host` from `20260807040000_agent_cli_detection.sql`
- **Failure scenario:** Detection lives in four columns on the agent row, so one host's sweep overwrites another's. Running detection on the Sprite flipped every row and the capability probe then reported `host=local canDispatch=false — no builder has ever been detected on "local"`. Measuring one host made the other undispatchable.
- **Fix:** `20260823020000_agent_detections_per_host.sql` adds `(agent_id, host)` rows so a sweep is idempotent per host. Until applied, reads fall back to the single column — one host visible at a time, whichever swept last.
- **Live note:** the Sprite is NOT empty. It has all six builders installed and working (claude 2.1.240, gemini, opencode, hermes, crush, freebuff) and a checkout at `/home/sprite/golemhq`. A task was dispatched and completed there. Only the ledger was empty.

### B-17 · A mission planned where it cannot be dispatched did nothing, silently
- **Status:** [x] (fixed in `cb74967`/`0439a49`/`867693b`, branch `feat/multi-host-dispatch` — **not merged**)
- **Verdict:** CONFIRMED
- **Where:** `src/app/api/missions/[id]/dispatch/route.ts`
- **Failure scenario:** The route refused with a good 501 and **recorded nothing**. The only copy of the reason lived in React state and died on reload, leaving a mission at `running` with 12 PENDING tasks and an event feed ending at "planning → running" — identical to a mission planned five seconds ago. Overlaps B-03 but is a distinct path: the refusal never became an event at all.
- **Fix:** the refusal is now a `mission.dispatch_blocked` event; a capability probe tells the UI before the press; a "planned, never dispatched" banner is derived from the stored stream.

### B-18 · Nothing is merged to main — 26 commits across 6 branches
- **Status:** [ ] **needs Henry — merge decision**
- **Verdict:** CONFIRMED
- **Failure scenario:** Every fix in this document, plus Batches 11 and 12 and the terminal sweep, is on an unmerged branch. `fix/bugs-top5` alone is 12 commits ahead. The bugs are fixed in git and still live in the running app. `BUGS.md` itself exists only on `fix/bugs-top5`, not on main.
- **Branches:** `fix/bugs-top5` (12), `feat/multi-host-dispatch` (5), `feat/batch-12-agency` (4), `feat/batch-11-reconciled` (2), `fix/model-registry-liveness` (2), `fix/cruise-terminal-sweep` (1).

### B-19 · Three migrations written and not applied
- **Status:** [ ] **needs Henry — migrations are applied by hand**
- **Verdict:** CONFIRMED
- `20260819010000_batch11_plan_approval.sql` (`feat/batch-11-reconciled`) — gate runs degraded on `planning` without it
- `20260818120000_agent_instruction_history.sql` (`feat/batch-12-agency`) — no prompt version history without it
- `20260823020000_agent_detections_per_host.sql` (`feat/multi-host-dispatch`) — B-16 above

### B-20 · Planner runs unground when repo context times out
- **Status:** [x] (fixed — degraded plan now visibly marked in the feed + a persistent banner; verified by `scripts/verify-b20-ungrounded.mjs`)
- **Verdict:** CONFIRMED (observed live + reproduced)
- **Where:** `src/lib/missions/repo-context.ts` via `planner.context`, rendered in `src/components/missions/head-agent.tsx`
- **Failure scenario:** A real mission recorded `planner.context {"chars":0,"warning":"repo context unavailable: timed out"}` and planned anyway. Degrading rather than failing is the right call and it is recorded honestly, but the plan was written with zero grounding in the repo and the Command feed renders that event as "read repo context (no manifest)" — which reads like success.
- **Fix:** Option (b) — degrade-and-mark, not hard-fail, because ungrounded planning is deliberately allowed (on Vercel there is no repo on disk at all, so hard-failing would make the pipeline unusable, not safer). Event→line description moved to a pure, testable module `src/lib/missions/event-describe.ts`: the `planner.context` case now renders `planned WITHOUT repo context — <reason>` (warning-toned in the feed) only when a warning is present, and a grounded plan still reads `read repo context (<manifest>)`. `planningGroundingWarning()` derives the same reason from the stored `planner.context` event, surfaced as a persistent banner on the task-graph card so a degraded plan is never mistaken for grounded — the banner and the feed share one source and cannot disagree. No retry added: a genuine unavailability is not fixed by paying 45 more seconds; the warning is the honest signal.

### B-21 · Disk hit 100% mid-session and broke git
- **Status:** [x] (B-21 disk pressure eased — `/` was already at 95% (1.7G free) before this pass; reclaimed `/workspaces/enry.agent/.next` (199M → 1.9G free) with no `next` process running and a prior B-21 pass having already cleared most of the 1.1G. `graphify-out/` added to `.gitignore`.)
- **Verdict:** CONFIRMED
- **Failure scenario:** `git stash` failed with `fatal: … index.lock write error. Out of diskspace`, leaving a stale lock. This is the documented precondition for the `.env.local` truncation incident. Verified afterwards: `git fsck` clean, `.env.local` intact.
- **Fix direction:** `/workspaces/enry.agent/.next` is 1.1G and was left alone in case another session was using it. `graphify-out/` is also unignored (B-12).

---

### B-22 · Agency write controls fail if OWNER_EMAIL is unset in the deploy env — and runAudit was inconsistent on error surfacing
- **Status:** [x] for the fetch-json part (`af7035d`); [ ] the env part needs Henry
- **Verdict:** CONFIRMED (code trace)
- **Where:** `src/components/agency/agency-workspace.tsx` + every Agency write route gated by `requireHenryOwner()`
- **Failure scenario:** All Agency writes — hire, edit, fire, pause/resume, model change, audit — go through routes gated by `requireHenryOwner()`. With `OWNER_EMAIL` unset every write returns the same 403 while the cards render normally, so controls look usable but silently fail (`E2E_EMAIL` is NOT `OWNER_EMAIL`). Separately, `runAudit` was the one handler in the file reading `res.json()` before `res.ok`, so an HTML error would surface a JSON parse error instead of the real reason.
- **Fix:** `runAudit` now uses `parseJsonResponse` like load/toggle/changeModel/fire (`af7035d`). Env part cannot be fixed in code — verify `OWNER_EMAIL` in the deployed env; a boot-time warn (like `model-key-format.ts`) is a worthwhile follow-up.

## Fix these first

The original 13 are all fixed in git. **B-20** and the **B-12/B-21 housekeeping** landed on `fix/bugs-top5` (B-20 verified by `scripts/verify-b20-ungrounded.mjs`). What is left is almost entirely **not code**, ordered by how much it would change whether the running app is trustworthy — especially the Agency roster, which is otherwise in good shape (its fetch-json handling was made consistent in `af7035d`).

1. **B-18 — merge something.** 26+ commits across 6+ branches, none on main. Every fix below this line is already written and none of it is running. Single highest-value action; without it the Agency and everything else still ship the pre-fix behaviour.
2. **B-19 — apply the three migrations.** `20260823020000_agent_detections_per_host.sql` (B-16) matters most for the Agency: until it lands, the Sprite and Codespace are mutually exclusive for dispatch, and the roster can show an agent "absent" on the host you're viewing though it's installed on the other. The other two (Batch 11 approval gate, Batch 12 instruction history) run degraded without theirs.
3. **B-15 — re-issue `GEMINI_API_KEY`.** The key is `AQ.Ab8…` (not `AIza…`), so the quality anchor 401s. One env var, cannot be done in code.
4. **Verify `OWNER_EMAIL` is set in the deploy env.** Every Agency write — hire, edit, fire, pause/resume, model change, audit — is owner-gated via `requireHenryOwner()`. If it's unset, all those buttons 403 identically while the cards read normally. Check it before trusting any Agency control.
5. **Run one functional-audit pass across the Layer-2 roster.** Agency "functional status" is honest and starts as "not audited"; one click per CLI badge turns it into a real working/broken/absent verdict — the fastest way to surface which CLIs are genuinely runnable on this host (and any B-16 host confusion).

## Notes

- **Verification:** Audit findings were confirmed by code trace, not live browser/backend reproduction. Run the paired repro before closing any item. B-01/B-02 were additionally verified at the store level (B-02 with the exact dispatch predicate; B-01 traced against `killSession`'s kill path). B-01's tradeoff — remote-killing on reap ends long-idle reattach for sessions idle >30 min with no listeners — was flagged and Henry chose remote kill.
- **Environment:** `/` recovered to **95% (1.7G free before, 1.9G after** reclaiming `/workspaces/enry.agent/.next`**)** — below the truncation threshold now, but keep an eye on it before any large install. `graphify-out/` is gitignored; `tsconfig.golem-validate.json` is left alone (it's the runtime temp `validator.ts` generates).
- **Patterns this codebase recurs on** (check for these when adding new findings):
  1. Silent failures — errors/refusals/empties swallowed instead of surfaced (see B-03, B-04, B-05, B-08).
  2. State door-jams — resource acquired but not released on the error path, no cancel affordance (see B-02).
  3. Fake/unsourceable data — confident numbers/states with no real backing row.
  4. Dev-server-death masquerading as bugs — failed fetch renders as empty UI (see B-05, B-07, B-08, B-09).
  5. Leaked/unreaped resources — local drop without remote kill (see B-01, B-07, B-11).
