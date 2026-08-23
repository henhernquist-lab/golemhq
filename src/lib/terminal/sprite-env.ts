// Seeding a Sprite workspace with the env vars it needs to actually run things.
//
// ─── The problem ──────────────────────────────────────────────────────
// A fresh clone on the Sprite has no .env.local, and `vercel env pull` needs
// the interactive device-auth flow, which dies with the session. That blocks
// any verification work on the Sprite that touches Supabase or a model
// provider.
//
// ─── What the Sprites API actually offers (measured, not assumed) ─────
// Sprite objects carry no env: GET /v1/sprites/<name> returns only id, name,
// status, url, timestamps and a null `environment_version`, and the create
// body takes `{name}`. The one working mechanism is REPEATED `env=NAME=value`
// query params on the exec URL — verified live: repeated params set several
// vars, a comma-separated list is taken as one literal value, and an arbitrary
// `&NAME=value` param is ignored. Values containing `=`, `/` and `?` survive
// URL-encoding intact.
//
// ─── Why secrets do NOT go through that mechanism ─────────────────────
// Query strings are logged. This codebase already refuses to put the Sprites
// auth token in one (see the terminal transport note in CLAUDE.md: a browser
// WebSocket cannot set an Authorization header, "and the alternative leaks the
// token in a query string"). A service-role key in an exec URL is the same
// mistake with a bigger blast radius. So sprite-manager.ts sends only
// non-secret display vars (TERM, COLORTERM) that way, and secrets go here
// instead — written over the already-authenticated WSS as ordinary terminal
// input, which is the same channel the user's keystrokes use and is not a URL.
//
// Nothing in this file contains a value. Names only; the values are read from
// the server's own process.env at call time.

import { writeInput } from './sprite-manager'

/**
 * The names a Sprite workspace needs to run this repo's verification paths:
 * Supabase reads/writes and one model provider for the Planner. Deliberately
 * a short allowlist rather than "everything in process.env" — seeding the
 * whole environment onto a long-lived box is how a key nobody meant to expose
 * ends up there.
 */
export const SEEDABLE_ENV = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'GLM_API_KEY',
  'OWNER_EMAIL',
] as const

export interface SeedResult {
  /** Names actually written — those present in the server's environment. */
  seeded: string[]
  /** Allowlisted names the server itself does not have. */
  missing: string[]
  path: string
}

/** Single-quoted shell literal, safe for a value containing anything. */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/**
 * Write an .env.local into `dir` on the Sprite, over the session's stdin.
 *
 * Uses printf with quoted literals rather than a heredoc: a heredoc's
 * terminator can collide with content, and the shell would swallow the rest of
 * the session if a value happened to contain it.
 *
 * Best effort by design — the caller gets back what was written so it can say
 * so, and a failure here must not tear down a working terminal.
 */
export async function seedSpriteEnv(sessionId: string, dir = '~/golemhq'): Promise<SeedResult> {
  const seeded: string[] = []
  const missing: string[] = []
  const lines: string[] = []

  for (const name of SEEDABLE_ENV) {
    const value = process.env[name]
    if (!value) {
      missing.push(name)
      continue
    }
    seeded.push(name)
    lines.push(`${name}=${value}`)
  }

  const path = `${dir}/.env.local`
  if (seeded.length > 0) {
    // `set +o history` keeps the values out of .bash_history on a box that
    // persists it for weeks.
    const body = lines.join('\n')
    const script =
      `set +o history\n` +
      `mkdir -p ${dir} && printf '%s\\n' ${shellQuote(body)} > ${path} && chmod 600 ${path}\n` +
      `set -o history\n`
    await writeInput(sessionId, script)
  }

  return { seeded, missing, path }
}
