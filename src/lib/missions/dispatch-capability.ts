// Can this host actually dispatch a mission, and if not, what should Henry do?
//
// Planning and dispatching have different requirements and nothing said so.
// Planning is a model call over HTTP and works anywhere; dispatching drives
// real builder CLIs against a real checkout and works only where those exist.
// A mission planned on Vercel therefore reached `running` with a full task
// graph and then sat there, because the dispatch route refused with a 501 that
// was never written to mission_events — the refusal lived in React state and
// died on the next reload. The mission looked healthy and idle rather than
// blocked. This turns that refusal into a value the UI can read before the
// press, and the dispatch route into something that records why it said no.
//
// ─── What "this host cannot dispatch" actually means ───────────────────
// Not what the old comment claimed. Builders never run in the serverless
// bundle on any host: adapter.ts, worktrees.ts and validator.ts all go through
// runHeadless, which resolves through backend() to a terminal session — the
// Sprite when VERCEL is set, node-pty otherwise. So "Vercel has no CLIs" was
// the wrong reason for the right refusal. The real reason is narrower and
// checkable: no builder has ever been DETECTED on the Sprite. Every row in the
// detection ledger reads detected_host 'local'. That is an unprovisioned host,
// not an impossible one, and saying so keeps the door open for the Sprite
// being provisioned later without a code change here.

import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { backend } from '@/lib/terminal/headless-run'
import {
  getDetections,
  listAgents,
  listHostDetections,
  type AgentDetectionRecord,
  type DetectionHost,
} from './store'
import { SchedulerError, dispatchableAgents } from './scheduler'

/** Where the builders for this request would actually run. */
export type DispatchHost = DetectionHost

export type BlockerCode =
  /** The exec backend is a host no builder has ever been detected on. */
  | 'host_unprovisioned'
  /** Every enabled layer-2 agent is confirmed missing on this host. */
  | 'builders_absent'
  /** There are no enabled layer-2 agents at all. */
  | 'no_builders_enabled'
  /** A capable host with nowhere to run: no checkout to cut worktrees from. */
  | 'no_repo_root'

export interface DispatchBlocker {
  code: BlockerCode
  /** One sentence, in Henry's words, about what is wrong. */
  message: string
  /** Concrete next steps. Rendered as a list; never empty. */
  remedy: string[]
}

/**
 * A host builders have actually been seen on.
 *
 * Derived from the detection ledger, which is the only real evidence of a
 * dispatch-capable host that exists today. Note what it is NOT: there is no
 * liveness here. `lastDetectedAt` is when someone ran detection, not proof the
 * host is reachable now. Callers must present it as "last seen", and the UI
 * says so. A registry with a heartbeat is Phase 2's job.
 */
export interface KnownHost {
  host: DispatchHost
  /** Agent names with a confirmed cli_path on that host. */
  builders: string[]
  lastDetectedAt: string | null
  /** True when this is the host serving the current request. */
  isCurrent: boolean
}

export interface DispatchCapability {
  canDispatch: boolean
  /** The host this request's builders would run on. */
  host: DispatchHost
  /** True when running on the Vercel deployment, which execs via the Sprite. */
  serverless: boolean
  blocker: DispatchBlocker | null
  /** Builders the Scheduler would actually consider here, right now. */
  readyBuilders: string[]
  /** The checkout dispatch would use, and whether it could be confirmed. */
  repoRoot: string | null
  repoRootVerified: boolean
  knownHosts: KnownHost[]
  /** True when detection has never run anywhere — nothing to reason from. */
  detectionMissing: boolean
}

/** The checkout the dispatch route would hand the Scheduler. */
export function resolveRepoRoot(): string | null {
  const configured = process.env.GOLEM_REPO_ROOT?.trim()
  if (configured) return configured
  // A serverless lambda's cwd is the bundle, not a checkout, and it is not the
  // filesystem the Sprite would run in either — so guessing is worse than
  // admitting there is nothing configured.
  if (process.env.VERCEL) return null
  return process.cwd()
}

/**
 * Read the capability of the host serving this request.
 *
 * Cheap on purpose: the UI calls it on mount, so it must not spawn a terminal.
 * That is why the repo root is checked with a filesystem stat rather than a
 * `git rev-parse` through runHeadless, and why it can only be verified on the
 * local host — the Sprite's filesystem is not this process's filesystem.
 */
export async function dispatchCapability(): Promise<DispatchCapability> {
  const host = backend().kind
  const serverless = !!process.env.VERCEL
  const repoRoot = resolveRepoRoot()
  const repoRootVerified = host === 'local' && !!repoRoot && existsSync(join(repoRoot, '.git'))

  let detections = new Map<string, AgentDetectionRecord>()
  let detectionMissing = false
  try {
    detections = await getDetections()
  } catch {
    // The detection columns arrive in a later migration than the roster. No
    // ledger is "nothing checked yet", not "nothing exists".
    detectionMissing = true
  }

  const enabled = await listAgents(2, true).catch(() => [])
  const byId = new Map(enabled.map((a) => [a.id, a]))

  const hosts = new Map<DispatchHost, KnownHost>()
  const add = (h: DetectionHost, agentName: string, at: string | null) => {
    const entry = hosts.get(h) ?? { host: h, builders: [], lastDetectedAt: null, isCurrent: h === host }
    entry.builders.push(agentName)
    if (!entry.lastDetectedAt || (at ?? '') > entry.lastDetectedAt) entry.lastDetectedAt = at
    hosts.set(h, entry)
  }

  // Per-host rows when the table exists; the single detected_host column
  // otherwise. The fallback is not equivalent and should not be mistaken for
  // it — that column holds one host, so whichever host swept last is the only
  // one visible, and every other host reads as unprovisioned.
  const perHost = await listHostDetections().catch(() => null)
  if (perHost) {
    for (const row of perHost) {
      if (!row.cliPath) continue
      const agent = byId.get(row.agentId)
      if (agent) add(row.host, agent.name, row.detectedAt)
    }
    if (perHost.length === 0) detectionMissing = true
  } else {
    for (const [agentId, row] of detections) {
      if (!row.detectedHost || !row.cliPath) continue
      const agent = byId.get(agentId)
      if (agent) add(row.detectedHost, agent.name, row.detectedAt)
    }
    if (detections.size === 0) detectionMissing = true
  }
  const knownHosts = [...hosts.values()].sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent))

  // One source of truth about what is dispatchable: ask the Scheduler's own
  // gate rather than reimplementing it. It throws where it would refuse to
  // run, so the throw IS the verdict — a second copy of this rule here would
  // be free to drift from the one that actually decides.
  let readyBuilders: string[] = []
  let blocker: DispatchBlocker | null = null
  try {
    const { agents } = await dispatchableAgents()
    readyBuilders = agents.map((a) => a.name)
  } catch (err) {
    const detail = err instanceof SchedulerError ? err.message : String(err)
    blocker = enabled.length === 0
      ? {
          code: 'no_builders_enabled',
          message: 'No layer-2 builders are enabled, so there is nothing to dispatch to.',
          remedy: ['Enable at least one builder in the Agency roster.'],
        }
      : {
          code: 'builders_absent',
          message: detail,
          remedy: [
            `Run CLI detection on "${host}" so the roster reflects what is installed.`,
            'Install at least one builder CLI on this host, or dispatch from a host that has one.',
          ],
        }
  }

  // A host the ledger has never seen a builder on. Checked after the Scheduler
  // gate because that gate is the stricter, evidence-based one; this catches
  // the case it cannot see — agents never detected anywhere are deliberately
  // kept dispatchable there, since never-checked is not known-absent.
  if (!blocker && !knownHosts.some((h) => h.isCurrent)) {
    const elsewhere = knownHosts.map((h) => h.host)
    blocker = {
      code: 'host_unprovisioned',
      message: detectionMissing
        ? `No builder has ever been detected on any host, so nothing confirms "${host}" can run one.`
        : `No builder has ever been detected on "${host}"${
            elsewhere.length ? ` — only on ${elsewhere.join(', ')}` : ''
          }.`,
      remedy: [
        serverless
          ? 'The Vercel deployment execs through the Sprite, and the Sprite has no builder CLIs installed. Dispatch from the Codespace, or provision the Sprite and run detection there.'
          : `Run CLI detection on "${host}" to record what is actually installed.`,
        ...(elsewhere.length
          ? [`Open Golem on a "${elsewhere.join('" or "')}" host and dispatch this mission there — the plan is already saved and any capable host can pick it up.`]
          : []),
      ],
    }
  }

  if (!blocker && !repoRoot) {
    blocker = {
      code: 'no_repo_root',
      message: 'No checkout is configured for builders to run in.',
      remedy: [
        'Set GOLEM_REPO_ROOT to the path of the repository on this host.',
        'Without it there is no repository to cut task worktrees from, so nothing can run.',
      ],
    }
  }

  return {
    canDispatch: blocker === null,
    host,
    serverless,
    blocker,
    readyBuilders,
    repoRoot,
    repoRootVerified,
    knownHosts,
    detectionMissing,
  }
}
