-- Per-host CLI detection. One agent can be installed on several hosts.
--
-- APPLY: Review, then run against your Supabase instance. Do NOT auto-apply.
--
-- ─── The bug this fixes ───────────────────────────────────────────────
-- 20260807040000_agent_cli_detection.sql put detection on the agent row:
-- cli_path, cli_version, detected_at, detected_host — one set of columns, one
-- host. recordDetection() UPDATEs those columns, so a detection sweep on the
-- Sprite overwrites the Codespace's results and vice versa. Detection is
-- last-write-wins across hosts.
--
-- That is not theoretical. Running detection on the Sprite (which has all six
-- builders installed and working) flipped every row to detected_host 'sprite',
-- and the capability probe then reported:
--
--   host=local  canDispatch=false  blocker=host_unprovisioned
--   No builder has ever been detected on "local" — only on sprite.
--
-- The Codespace — the host where everything actually runs — became
-- undispatchable because another host was measured. Exactly backwards.
--
-- ─── Why a table and not more columns ─────────────────────────────────
-- The fact being recorded is (agent, host) → path. That is a many-to-many, and
-- widening the agent row again would just move the ceiling from two hosts to
-- three. The composite primary key is what makes a sweep idempotent per host:
-- upserting 'sprite' results cannot touch the 'local' row.
--
-- ─── Until this is applied ────────────────────────────────────────────
-- Every read tolerates this table being absent and falls back to the single
-- detected_host column, which is today's behaviour: one host visible at a
-- time, whichever ran detection last. recordDetection keeps writing the legacy
-- columns too, so nothing regresses if this is never applied and nothing
-- breaks for code still reading them.

create table if not exists public.agent_detections (
  agent_id     uuid not null references public.agents(id) on delete cascade,
  -- 'local' (Codespace node-pty) or 'sprite' (Fly Sprite). Text, not an enum:
  -- a third host kind should not need a migration to be recordable.
  host         text not null,
  -- Null means "checked on this host and ABSENT" — deliberately distinct from
  -- having no row at all, which means never checked there. The scheduler
  -- relies on that difference: never-checked stays dispatchable, confirmed
  -- absent does not.
  cli_path     text,
  cli_version  text,
  detected_at  timestamptz not null default now(),

  primary key (agent_id, host)
);

create index if not exists idx_agent_detections_host
  on public.agent_detections(host, detected_at desc);

comment on table public.agent_detections is
  'Which builder CLIs exist on which host. Supersedes agents.detected_host, which could only hold one host at a time.';

alter table public.agent_detections enable row level security;

-- Written only by the server via the service-role client, which bypasses RLS.
-- No anon policy: this describes the execution environment and a browser has
-- no reason to read or write it.
