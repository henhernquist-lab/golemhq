# Phase 2 — Multi-host dispatch: scope, not a build

Phase 1 made a blocked dispatch impossible to miss. It did not make dispatch
multi-host. This is the proposal for that, plus the parts of it I think are
wrong.

---

## 0. The reframing that changes the design

**"Dispatch to whatever I have open" is a category error as stated, and the
brief already half-suspects it.**

A Forge tab is a browser. A browser cannot execute `claude --permission-mode
acceptEdits`. When Henry has Forge open, the CLIs run on the Next.js server
process that *serves* Forge — the Codespace — and the tab is a viewport onto
it. Closing the tab does not stop a builder; opening a second tab does not add
a host. So the tab is not the unit of anything.

The real unit splits in two, and today the codebase conflates them:

| Role | What it does | Who plays it today |
|---|---|---|
| **Dispatcher** | Runs `scheduleTasks`, talks to Postgres | Codespace Next server, Vercel Next server |
| **Executor** | Runs the CLI, holds the checkout | Codespace (node-pty), the Sprite |

`backend()` in `src/lib/terminal/headless-run.ts` fuses them: one global
singleton, chosen by `process.env.VERCEL`, that every caller resolves
implicitly. The Vercel server is a dispatcher whose executor is the Sprite. The
Sprite is an executor that never runs Golem code at all.

**Phase 2's actual job is to separate those two roles.** "Which host runs this
task" only becomes a question the scheduler can ask once `backend()` stops
being a singleton and becomes `backend(hostId)`. Everything below assumes that
refactor is the spine; the registry is what feeds it.

---

## 1. Registration and liveness — I recommend against the persistent connection

The brief prefers "an outbound persistent connection from each host". I think
that is the wrong mechanism here, for two concrete reasons:

1. **Vercel cannot host the other end.** A persistent inbound WebSocket needs a
   long-lived server process. The deployment is serverless. This is the same
   constraint that already forced SSE-for-output/POST-for-input on the terminal
   (`CLAUDE.md`, Terminal section) — a socket mesh would hit it again.
2. **There is already a proven liveness primitive in this repo**, at exactly
   the right granularity, and the brief asks me to relate the busy signal to it
   anyway: `leases.heartbeat_at` + `reapOrphanedLeases()`
   (`src/lib/missions/leases.ts:252,264`). A lease is alive because its holder
   keeps beating; silence is death. `runOne()` beats every 60s
   (`src/lib/missions/scheduler.ts`). That pattern already survives lambda
   churn, needs no inbound connectivity, and is understood.

**Proposal: heartbeat rows in Postgres, not sockets.** Supabase is the one
thing every host already reaches. Each host process writes a row every ~30s.
`last_beat_at` older than ~90s = not available. Identical semantics to leases,
one table up.

### What actually constitutes an available host

A host is available for dispatch when **all** of these hold. Anything less is
the current false-positive:

- It has beaten within the TTL (process alive, DB reachable).
- It advertises at least one CLI the task's agent needs, **detected on that
  host** — the `detected_host` distinction Phase 1 leaned on.
- It has a checkout: `GOLEM_REPO_ROOT` resolving to a real repo *on that host*.
- It is under its concurrency cap.

Note what is deliberately absent: "a browser tab is open".

### The direction of work — pull, not push

Given heartbeats, how does a dispatcher hand a task to a chosen executor?

- **Push** (dispatcher calls the host's URL) needs every host publicly
  reachable. Codespace forwarded ports are auth-walled and rotate. Fragile.
- **Pull** (each host polls for tasks claimed to it) needs no inbound
  connectivity at all, and composes with leases: a host claims a task the same
  way a task claims paths.

**Pull wins, and it reframes the feature honestly: Phase 2 is a work queue with
host affinity, not a socket mesh.** The scheduler stops *executing* and starts
*enqueueing*; each host runs a worker loop claiming tasks it is capable of.

This is a real architectural change and should be said plainly rather than
smuggled in as "multi-host dispatch".

---

## 2. Proposed schema (written here, not as a migration — Phase 2 is scope only)

```sql
create table if not exists public.dispatch_hosts (
  id            text primary key,          -- stable per host, not per process
  kind          text not null,             -- 'local' | 'sprite' | 'node'
  label         text,                      -- "Codespace", "enry-terminal"
  repo_root     text,                      -- checkout on THAT host
  max_concurrent integer not null default 1,
  capabilities  jsonb not null default '{}'::jsonb,
  last_beat_at  timestamptz not null default now(),
  busy_slots    integer not null default 0,
  created_at    timestamptz not null default now()
);
create index if not exists idx_dispatch_hosts_live
  on public.dispatch_hosts(last_beat_at desc);
```

Plus one nullable column on `tasks`: `claimed_host text`. Null = any capable
host may claim. That column is what makes the pull loop safe, and it mirrors
`assigned_agent`, which already works the same way.

**Every read must tolerate the table being absent** (`isTableMissing`, as
`session-store.ts` and `getDetections()` already do) and degrade to today's
single-host behaviour. Migrations are written by agents and applied by Henry.

---

## 3. Capability metadata

`capabilities` jsonb, so adding a capability is not a migration:

```jsonc
{
  "clis": ["claude", "gemini", "opencode", "hermes"],  // from cli-detect.ts
  "browser": true,        // Playwright + a browser binary — validators need this
  "blender": true,        // BLENDER_BIN resolves (see assets/blender.ts)
  "git": true             // a real checkout, not a read-only bundle
}
```

`clis` should be **populated by the existing detector, not hand-written**:
`src/lib/missions/cli-detect.ts` already produces exactly this per host and
already records which host it ran on. Phase 2 should write its output into the
host row instead of only into `agents.cli_path`.

**Pushback: `has-local-model` is speculative.** No task type today asks for a
local model, and nothing in the registry can consume it. Adding the key costs
nothing; populating and routing on it is invented work. Leave it out until a
task needs it. `browser` is real (the validators shell out to Playwright), so
that one earns its place now.

---

## 4. Availability / busy, at host granularity

Reuse the lease vocabulary rather than inventing a second one:

- `busy_slots` incremented on claim, decremented in the same `finally` that
  already releases leases in `runOne()`. That `finally` is load-bearing and
  proven — it releases on success, failure and throw.
- A host whose heartbeat stops is reaped exactly like a lease: its claimed
  tasks are released back to `claimed_host = null` and become claimable again.
  `reapOrphanedLeases()` is the template, including the part where the reaper
  must be safe to run concurrently from several dispatchers.
- **Leases stay task-level and repo-scoped.** Host-level busy is a scheduling
  hint; leases remain the correctness mechanism. Do not merge them — leases
  guard *files*, slots guard *capacity*, and conflating them would reintroduce
  the misattribution the worktree isolation exists to prevent.

---

## 5. Scheduler extension

Keep `pickAgent`'s shape. It scores candidates and returns `{ choice,
rationale }`, and the rationale is what makes the audit trail readable. Add a
sibling, do not rewrite it:

```ts
function pickHost(task, agent, hosts): { host: DispatchHost; rationale: string }
```

Ordering matters and is not arbitrary: **agent first, then host.** The agent
determines which CLI is required; the CLI constrains which hosts qualify.
Choosing a host first would mean discovering the chosen agent cannot run there.

Selection: filter to hosts that are live, have the agent's CLI, satisfy the
task's declared capability needs, and have a free slot — then take the one with
the most free slots (spread), breaking ties by lowest latency-to-DB if that is
ever measured.

**Pushback: cost/latency routing is premature.** Batch 12 established that
`usage_log` has no agent, task, or mission column, so per-agent cost is not
attributable today — per-*host* cost is further away still. Routing on cost
would be routing on a number nobody can source. Defer it, and say so, rather
than shipping a knob backed by a guess.

---

## 6. The no-host case

Same answer as Phase 1, and Phase 1 already built the surface: when no live
host qualifies, `DispatchGate` shows the blocked panel, records
`mission.dispatch_blocked` durably, and asks which host to use. Phase 2 only
changes the *content* of that panel — the host list stops being "last detected
14d ago" from the detection ledger and becomes "beating 20s ago, 2 slots free".

The Phase 1 UI was deliberately built so that swap is a data change, not a
rewrite. The "last seen is not a heartbeat" disclaimer it renders today is the
exact thing Phase 2 deletes.

---

## 7. Reusable inventory

**Reusable as-is**

| Thing | Where | Why it fits |
|---|---|---|
| Heartbeat + reap semantics | `missions/leases.ts:252,264` | Same liveness problem, one level up |
| Best-effort store pattern | `terminal/session-store.ts` | Every read tolerates a missing table |
| Durable-index precedent | `20260805023000_cloud_terminal_sessions.sql` | A host row is the same idea as a session row |
| Per-host CLI detection | `missions/cli-detect.ts` | Already records `detected_host`; already produces the `clis` list |
| Capability probe + gate UI | `missions/dispatch-capability.ts`, `dispatch-gate.tsx` | Phase 1; host list is already a rendered array |
| `pickAgent` scoring shape | `missions/scheduler.ts` | `pickHost` should mirror it, incl. the rationale string |
| Worktree isolation | `missions/worktrees.ts` | Already per-task and already cut from a configurable root |
| Sprite exec transport | `terminal/sprite-manager.ts` | An executor that is not a Golem process — the model for `kind: 'sprite'` |

**Genuinely new**

- `dispatch_hosts` table + `tasks.claimed_host`.
- A heartbeat writer in each host process (and deciding where it lives — a
  Next.js instrumentation hook, not a route).
- The **pull/claim worker loop**. This is the largest new piece and the one
  with real concurrency risk: two hosts must never claim the same task.
  Needs a conditional update (`update … where claimed_host is null`) as the
  atomic primitive, exactly as the partial unique index enforces one active
  mission per repo today.
- `backend(hostId)` — turning the singleton into a lookup. Touches every
  `runHeadless` caller. **This is the riskiest refactor in the proposal** and
  the reason for the sub-plan below.

---

## 8. Phased sub-plan

- **2a — Registry, read-only.** Table, heartbeat writer, `/api/hosts`. Nothing
  routes on it. `DispatchGate` swaps "last detected" for live beats. Ships
  value immediately (Henry can finally see which hosts are up) at near-zero
  risk, and validates the heartbeat before anything depends on it.
- **2b — Capability population.** `cli-detect` writes into the host row.
  Capability matching runs in *shadow*: log which host would have been chosen,
  route nothing. Cheap way to find out whether the matcher is right.
- **2c — `backend(hostId)`.** The refactor, alone, behind a flag defaulting to
  today's behaviour. No queue yet.
- **2d — Claim queue.** `claimed_host`, the atomic claim, the worker loop.
  Single extra host first (Codespace + Sprite), concurrency 1.
- **2e — Spread.** `pickHost` picks among ≥2 live hosts. Only now is the
  original feature actually delivered.

If runway runs out, **stopping after 2a is a real product improvement** and not
a half-built feature. That is the main reason for this ordering.

---

## 9. What I think is wrong or over-built

1. **"Dispatch across hosts I have open"** — tabs are not hosts (§0). The
   feature Henry wants is "use my Codespace and my Sprite at once", which is
   two hosts, not N.
2. **Persistent outbound connections** — unimplementable against Vercel, and
   unnecessary given the lease heartbeat already solves this (§1).
3. **Cost/latency routing** — no sourceable data (§5). Cut.
4. **`has-local-model`** — speculative (§3). Cut until something consumes it.
5. **The honest ceiling: there are two hosts, and one of them has no
   builders.** Every detection row reads `detected_host = 'local'`. Until the
   Sprite is provisioned with CLIs and a checkout, a multi-host scheduler has
   exactly one host to choose from and the whole registry is scaffolding around
   N=1. **Provisioning the Sprite is the prerequisite, and it is cheaper than
   any of 2a–2e.** I would do that first and re-measure whether the registry is
   still the bottleneck.
