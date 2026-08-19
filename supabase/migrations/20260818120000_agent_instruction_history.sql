-- Version history for per-agent standing instructions.
--
-- APPLY: Review, then run against Supabase. Do NOT auto-apply.
--
-- ─── Why ──────────────────────────────────────────────────────────────
-- agents.instructions holds only the CURRENT text. It is prepended verbatim to
-- every task that agent runs (src/lib/missions/adapter.ts — getAgentInstructions
-- then INSTRUCTIONS_HEADING), so editing it silently changes the behaviour of
-- every future dispatch with no way to see what it used to say or to put it
-- back. This table is the append-only record of previous versions.
--
-- One row is written per SAVE, holding the text that was replaced — so the
-- newest row is the previous version, and agents.instructions remains the
-- single source of truth for what is live. Nothing reads history at dispatch.
--
-- ─── Tolerating the unapplied state ───────────────────────────────────
-- src/lib/missions/instruction-history.ts treats a missing relation as "no
-- history yet" rather than an error, so the editor saves and works normally
-- before this runs; only the history list stays empty.

create table if not exists public.agent_instruction_history (
  id          uuid primary key default gen_random_uuid(),
  agent_id    uuid not null references public.agents(id) on delete cascade,

  -- The text that was REPLACED by the save this row records. Nullable because
  -- the first time instructions are set there was no previous text.
  instructions text,

  -- Who saved, when. Nullable: a save made by a script has no session.
  saved_by    uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);

-- The only query this serves: "show me this agent's history, newest first".
create index if not exists idx_agent_instruction_history_agent
  on public.agent_instruction_history(agent_id, created_at desc);

alter table public.agent_instruction_history enable row level security;
-- Writes go through the service-role client in the owner-gated PATCH route,
-- which bypasses RLS. No anon policy is granted.
