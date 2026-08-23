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
- **Status:** [ ]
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
- **Status:** [x] (already committed — all files listed in the original audit were tracked by `c13f470`; nothing remains untracked)
- **Verdict:** CONFIRMED
- **Where:** Untracked at time of audit: `src/app/api/uptime/`, `src/app/api/version/`, `tests/uptime.spec.ts`, `tsconfig.golem-validate.json`, `scripts/tmp-*.mjs`.
- **Failure scenario:** `/api/uptime` is referenced by `tests/uptime.spec.ts` and head-agent's placeholder text, but is untracked — a clean checkout fails the uptime spec and 404s the route.
- **Fix direction:** All files now committed; nothing left untracked.

### B-13 · Agency "one pass over the event stream" comment overstates
- **Status:** [ ]
- **Verdict:** SUSPECTED
- **Where:** `src/components/agency/agency-workspace.tsx:236-241` — `deriveAgentActivity` (filter+sort) runs once *per agent*, not once total.
- **Failure scenario:** At ≤60 events × ~17 agents this is negligible today; not a real perf issue, but the invariant will bite if the activity window grows.
- **Fix direction:** Single shared pass building per-agent lists, then derive.

---

## Fix these first

~~1. **B-01 — Sprite reaper remote kill.**~~ ✅ `4864f32`
~~2. **B-02 — Mission stuck at `running` on task failure.**~~ ✅ `54a2bf5`
~~3. **B-03 — Invisible failure reasons in the Command feed.**~~ ✅ `811f2aa`
~~4. **B-06 — Restore the emptied org-chart migration.**~~ ✅ restored (working tree matches HEAD)
~~5. **B-04 — agent-cockpit's missing `!res.ok`.**~~ ✅ `7753579`
~~6. **B-05 — Mission detail failures render as "no tasks".**~~ ✅ (this session)
~~7. **B-07 — Drive terminal failures are console-only.**~~ ✅ (this session)
~~8. **B-08 — ApprovalGate first-load vanishes.**~~ ✅ `e106420`
~~9. **B-10 — HTML error pages parsed as JSON.**~~ ✅ (this session)
~~10. **B-11 — cloud_terminal_sessions rows accumulate forever.**~~ ✅ (this session)
~~11. **B-12 — Uncommitted leftover work.**~~ ✅ (already committed)

All eleven fixed on branch `fix/bugs-top5` (local only, not pushed). Next candidates: **B-09** (Forge `.enryrules` save failure invisible), **B-13** (already fixed in `f61d71e`).

---

## Notes

- **Verification:** Audit findings were confirmed by code trace, not live browser/backend reproduction. Run the paired repro before closing any item. B-01/B-02 were additionally verified at the store level (B-02 with the exact dispatch predicate; B-01 traced against `killSession`'s kill path). B-01's tradeoff — remote-killing on reap ends long-idle reattach for sessions idle >30 min with no listeners — was flagged and Henry chose remote kill.
- **Environment:** `/` is at **99% disk usage** (30G used / 600M free) — the documented precondition for `.env.local` truncation is currently met. Free space before any large install.
- **Patterns this codebase recurs on** (check for these when adding new findings):
  1. Silent failures — errors/refusals/empties swallowed instead of surfaced (see B-03, B-04, B-05, B-08).
  2. State door-jams — resource acquired but not released on the error path, no cancel affordance (see B-02).
  3. Fake/unsourceable data — confident numbers/states with no real backing row.
  4. Dev-server-death masquerading as bugs — failed fetch renders as empty UI (see B-05, B-07, B-08, B-09).
  5. Leaked/unreaped resources — local drop without remote kill (see B-01, B-07, B-11).
