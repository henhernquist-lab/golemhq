// Do the configured provider keys even look like keys for their provider?
//
// GEMINI_API_KEY held a 53-character value beginning "AQ.Ab8". Google AI Studio
// keys begin "AIza". Every Gemini call returned 401 "Request had invalid
// authentication credentials", which reads as an expired key, so the model sat
// in the registry looking merely unlucky. It took probing three auth styles
// across two endpoints to establish that the key was simply the wrong kind of
// credential. A four-character prefix check would have said so immediately.
//
// Warn, never block. A prefix is a heuristic: providers add key formats, and a
// check that refused to start on an unrecognised prefix would turn a cosmetic
// mismatch into an outage. The 401 is the authority on whether a key works —
// this only explains a likely reason faster than a manual probe would.

export interface KeyFormatWarning {
  envVar: string
  provider: string
  expected: string
  /** Never the key. Length and a short prefix are enough to identify it. */
  sawPrefix: string
  sawLength: number
}

interface KeyRule {
  envVar: string
  provider: string
  /** Human description of the expected shape, for the warning text. */
  expected: string
  matches: (key: string) => boolean
}

// Only providers whose key format is documented and stable enough to assert on.
// A provider without a reliable prefix belongs here as nothing, not as a guess.
const RULES: KeyRule[] = [
  {
    envVar: 'GEMINI_API_KEY',
    provider: 'Google AI Studio',
    expected: 'starts with "AIza"',
    matches: (k) => k.startsWith('AIza'),
  },
  {
    envVar: 'GROQ_API_KEY',
    provider: 'Groq',
    expected: 'starts with "gsk_"',
    matches: (k) => k.startsWith('gsk_'),
  },
  {
    envVar: 'GLM_API_KEY',
    provider: 'NVIDIA NIM',
    expected: 'starts with "nvapi-"',
    matches: (k) => k.startsWith('nvapi-'),
  },
  {
    envVar: 'NVIDIA_API_KEY',
    provider: 'NVIDIA NIM',
    expected: 'starts with "nvapi-"',
    matches: (k) => k.startsWith('nvapi-'),
  },
]

/**
 * Configured keys whose shape does not match their provider's.
 *
 * An unset key is not a mismatch — that is "not configured", which the model
 * registry already reports through isModelConfigured(). Only a key that is
 * present and looks wrong is worth a word.
 */
export function checkKeyFormats(env: NodeJS.ProcessEnv = process.env): KeyFormatWarning[] {
  const warnings: KeyFormatWarning[] = []
  for (const rule of RULES) {
    const key = env[rule.envVar]?.trim()
    if (!key) continue
    if (rule.matches(key)) continue
    warnings.push({
      envVar: rule.envVar,
      provider: rule.provider,
      expected: rule.expected,
      sawPrefix: key.slice(0, 6),
      sawLength: key.length,
    })
  }
  return warnings
}

/** One line per mismatch. Prefix and length only — never the key itself. */
export function formatKeyWarnings(warnings: KeyFormatWarning[]): string[] {
  return warnings.map(
    (w) =>
      `[model-keys] ${w.envVar} does not look like a ${w.provider} key — expected ${w.expected}, ` +
      `got ${w.sawLength} chars starting "${w.sawPrefix}…". Calls will likely 401. ` +
      `This is a format heuristic, not a verdict: run \`pnpm verify:models\` to see the real status.`,
  )
}
