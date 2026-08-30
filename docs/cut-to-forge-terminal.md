# Cut Golem HQ to Forge + Terminal — plan

Worktree: `/workspaces/golem-cut`, branch `chore/cut-to-forge-terminal` off `origin/main` (5fd2887).
Do NOT touch `/workspaces/enry.agent` — it has another live session's uncommitted LARP-engine deletion in progress.

## Goal
Only `/forge` and Forge's built-in terminal (`DriveTerminalWorkspace`) survive as user-facing surfaces.
Remove: standalone Missions (`/missions`), standalone Agency (`/agency`), multi-host Coordinator/leasing/worktree
layer (Batch 6/6.5), The Room/Atelier (`/atelier`, `src/components/room/*`), standalone `/resources/terminal`
(`LiveTerminal`/`TerminalChat`), Prompt Engineer (`/scribe`, `/api/architect/chat`), and the live Cruise
scan/autofix feature (`cruise_repos`/`cruise_goal_runs`/`cruise_scans`, ~18 `/api/cruise/*` routes, homepage card,
mobile nav, Room cruise.* states).

## Decided (locked answers from Henry)
1. Terminal survivor = Forge's built-in `DriveTerminalWorkspace`. `/resources/terminal` + `LiveTerminal` +
   `TerminalChat` are deleted outright.
2. Multi-host layer is stripped now, not deferred: delete `coordinator.ts`, `leases.ts`, `worktrees.ts`,
   `host-capability.ts`; rewrite `scheduler.ts` to dispatch single-host directly (Forge's Command tab still needs
   a working dispatch path — this is a real code change, not just a deletion). Drop `leases` and
   `agent_detections` tables (migration file only, Henry applies).
3. The live Cruise scan/autofix feature IS in scope too (distinct from the old Cruise chat UI, which was already
   gone before this task started).

## Kept because shared (Forge/Terminal depend on them too)
- `WorkspaceShell`, `TabStrip`, `StatusBadge` (`src/components/workspace/*`) — Forge's Command tab (`head-agent.tsx`)
  uses all three.
- `ApprovalGate` (`src/components/missions/approval-gate.tsx`) — used by `head-agent.tsx` too. Keep the file,
  remove `missions-workspace.tsx`'s usage only (that whole file is deleted anyway).
- `src/lib/missions/store.ts`, `planner.ts`, `adapter.ts`, `validator.ts`, `approval.ts`, `agent-chat.ts`,
  `functional-audit.ts`, `budget.ts`, `event-describe.ts`, `cli-detect.ts`, `github.ts`, `repo-context.ts` —
  Forge's Command tab runs the real planner → scheduler → adapter → approval pipeline via `/api/missions/start`
  and `/api/missions/[id]/dispatch`. `missions`/`tasks`/`task_results`/`agents` DB tables stay (Forge's runtime
  backend now), only the *standalone dashboards* on top go.
- `mission_events` table and `recordEvent()` — Forge's Command tab reads this stream live and writes to it via
  the pipeline above. Only Missions/Agency-*specific* UI consumers of it are cut.
- `src/lib/terminal/pty-manager.ts`, `sprite-manager.ts`, `headless-run.ts`, `write-ops.ts`, `nl-edit.ts` — used by
  both Forge's PTY terminal and (until stripped) Missions' headless builder execution.

## Deleted
- Routes: `src/app/missions/`, `src/app/agency/`, `src/app/atelier/` (Room; NOT `src/app/atelier/lab/` — separate
  Lab feature, different meaning of "atelier", stays), `src/app/resources/terminal/`, `src/app/scribe/`,
  `src/app/api/missions/agents/*`, `src/app/api/agency/`, `src/app/api/architect/`, all `/api/cruise/*` (~18
  routes) + `src/app/api/cron/cruise-tick/`.
- Components: `src/components/missions/missions-workspace.tsx` (+ any component only it uses), `src/components/agency/*`,
  `src/components/room/*` (31 files), `src/components/terminal/live-terminal.tsx`, `terminal-chat.tsx`,
  `terminal-overlay.tsx` (mounted globally in `layout.tsx` — must remove that mount too), dead
  `src/components/agent/agent-cockpit.tsx` (zero importers already), `src/components/dashboard/cruise-status-card.tsx`,
  `src/components/mobile/CruiseAutoCard.tsx`, `CruiseScheduleSheet.tsx`.
- Lib: `src/lib/missions/coordinator.ts`, `leases.ts`, `worktrees.ts`, `host-capability.ts`, `src/lib/cruise/*`,
  `src/lib/workspace-state.ts` (Room-only, confirm no Forge use first).
- Nav: `left-sidebar.tsx` (Missions/Agency/Atelier/Prompt Engineer entries), `top-bar.tsx` (CRUMBS for same),
  `command-palette.tsx` (NAV_ITEMS for same), `MobileNav.tsx`/`m/status`/`m/inbox` Cruise references.
- DB tables (migration file, not live DDL): `agents`, `leases`, `agent_detections`, `cruise_repos`,
  `cruise_goal_runs`, `cruise_goal_steps`, `cruise_scans`. NOTE: `agents`/`tasks`/`missions`/`task_results` are
  NOT droppable — see "kept" above.

## Open questions / risk
- `scheduler.ts` rewrite (single-host dispatch) is the one place behavior could regress for Forge itself — needs
  a real plan-mission → dispatch → build cycle run before/after to prove no regression.
- Not yet audited in detail: exact Cruise route list, exact Room→mission_events write coupling removal,
  whether `workspace-state.ts` has any non-Room consumer.

## Changelog
- 2026-08-30: Plan created after Phase 1 audit + Henry's answers to the 3 open questions (terminal survivor,
  multi-host strip timing, Cruise scope).
- 2026-08-30: CORRECTION — "multi-host Coordinator/leasing/worktree layer (Batch 6/6.5)" was NOT stripped.
  `coordinator.ts`/`leases.ts`/`worktrees.ts` were deleted, then restored after discovering they are core
  single-host pipeline infrastructure (per-task worktree isolation → `golem/task/<id>` branch → approval-gate
  merge, and file-collision safety), used unconditionally by `dispatch/route.ts` (`isolate: true` always) —
  not multi-host-specific. The actual multi-host-across-physical-hosts feature (from the earlier, separate
  "MULTI-HOST DISPATCH" build spec) lives only on the unmerged `feat/multi-host-dispatch` branch and was never
  on `main` — nothing to remove there. `host-capability.ts` (real per-host CLI detection) also does not exist
  on `main`; it's uncommitted work in the other session's dirty `enry.agent` tree. Net: no multi-host code was
  removed from `main`, because none existed on `main` outside the unmerged branch.
- 2026-08-30: DB migration skipped entirely. Every table considered for dropping is still read by a surviving
  feature: `leases`/`agents`/`tasks`/`missions`/`task_results` by the core pipeline (see above); `cruise_repos`/
  `cruise_goal_runs`/`cruise_goal_steps`/`cruise_scans` by two kept, live features — `src/lib/notifications.ts`
  (Shard's `/m/inbox`) and `src/lib/usage/activity.ts` (homepage `ActivityStrip`'s recent-error field). Deleting
  the Cruise UI/API leaves both reading orphaned-but-undropped tables, which degrades gracefully (empty results,
  not errors) rather than breaking — but means Inbox now permanently shows nothing and the activity widget's
  error indicator can never fire again. Flagged to Henry as a follow-up decision, not fixed here (out of the
  audited scope, and fixing it means editing two more live files this task didn't map).
- 2026-08-30: Verification gap — `pnpm dev` (Turbopack) fails in this worktree with `TurbopackInternalError:
  Symlink [project]/node_modules is invalid, it points out of the filesystem root`, reproducible even after a
  real (non-symlinked) `pnpm install` and a `turbopack.root` override; root cause not isolated (suspected
  interaction between Turbopack's root inference and the `git worktree` checkout, unrelated to this diff — scoped
  `tsc` and `eslint` are both clean). `next build` was attempted as a fallback and was killed silently, consistent
  with an OOM (this container is documented to SIGTERM whole-project `tsc`; the same memory ceiling likely caught
  a cold Turbopack production build). Live runtime verification of Forge/Terminal could not be completed from
  this worktree — recommend a Vercel Preview deploy of this branch as the real verification, consistent with the
  house precedent that a green Vercel build is proof the project builds when local tooling can't confirm it.
