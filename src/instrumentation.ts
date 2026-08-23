// Next.js startup hook — runs once per server process, before any request.
//
// Currently one job: say so at boot when a configured provider key does not
// look like a key for its provider. GEMINI_API_KEY held an "AQ.Ab8…" value
// where Google AI Studio issues "AIza…" keys, and the only symptom was a 401
// at call time that read as an expired credential. A boot line naming the
// variable is cheaper than the probe it took to find that.
//
// Warn-only, and guarded so a throw here can never stop the server starting —
// a diagnostic that takes the app down is worse than the thing it diagnoses.

export async function register() {
  // Edge and browser bundles have neither process.env nor a reason to check.
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  try {
    const { checkKeyFormats, formatKeyWarnings } = await import('@/lib/model-key-format')
    for (const line of formatKeyWarnings(checkKeyFormats())) console.warn(line)
  } catch {
    /* diagnostics must never block boot */
  }
}
