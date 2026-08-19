// Pure parsing of a builder CLI's newline-delimited JSON stream.
//
// Extracted from agent-chat.ts so the Agency's client components can render
// tool calls without importing that module. agent-chat.ts reaches the mission
// adapter and, through it, node-pty — a native addon — so importing it from a
// client component pulled `fs` into the browser bundle and broke the page.
// This file has no I/O and no imports at all, which is what makes it safe on
// both sides. agent-chat.ts re-exports from here, so there is still one parser.

export interface ToolCall {
  name: string
  /** One-line summary of the arguments, for the thread. */
  summary: string
  /** Truncated result text, when the CLI reported one. */
  result: string | null
}

interface ParsedStream {
  text: string
  toolCalls: ToolCall[]
  sessionId: string | null
}

/** Arguments vary wildly per tool; show the one field a human cares about. */
function summariseInput(name: string, input: Record<string, unknown>): string {
  const first =
    input.file_path ?? input.path ?? input.command ?? input.pattern ?? input.url ?? input.query ?? input.prompt
  if (typeof first === 'string') return first.length > 120 ? `${first.slice(0, 120)}…` : first
  const json = JSON.stringify(input ?? {})
  return json.length > 120 ? `${json.slice(0, 120)}…` : json
}

/**
 * Pull tool calls, the final answer and the CLI's session id out of the
 * newline-delimited JSON stream.
 *
 * Tolerant of non-JSON lines by design: the shell echoes the command, hooks
 * print warnings, and a strict parser would throw away a perfectly good
 * transcript because a SessionEnd hook complained about a missing module.
 */
export function parseStructuredStream(raw: string): ParsedStream {
  const calls = new Map<string, ToolCall>()
  const order: string[] = []
  let text = ''
  let sessionId: string | null = null

  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    let event: Record<string, unknown>
    try {
      event = JSON.parse(trimmed)
    } catch {
      continue
    }

    if (typeof event.session_id === 'string') sessionId = event.session_id

    if (event.type === 'assistant') {
      const message = event.message as { content?: unknown[] } | undefined
      for (const block of message?.content ?? []) {
        const b = block as { type?: string; text?: string; name?: string; id?: string; input?: Record<string, unknown> }
        if (b.type === 'tool_use' && b.name && b.id) {
          calls.set(b.id, { name: b.name, summary: summariseInput(b.name, b.input ?? {}), result: null })
          order.push(b.id)
        }
      }
      continue
    }

    // Tool results arrive as a synthetic user turn referencing the call id.
    if (event.type === 'user') {
      const message = event.message as { content?: unknown[] } | undefined
      for (const block of message?.content ?? []) {
        const b = block as { type?: string; tool_use_id?: string; content?: unknown }
        if (b.type === 'tool_result' && b.tool_use_id) {
          const call = calls.get(b.tool_use_id)
          if (call) {
            const body = typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '')
            call.result = body.length > 400 ? `${body.slice(0, 400)}…` : body
          }
        }
      }
      continue
    }

    // The `result` event carries the final answer verbatim, which is more
    // reliable than stitching together streamed text blocks.
    if (event.type === 'result' && typeof event.result === 'string') text = event.result
  }

  return { text, toolCalls: order.map((id) => calls.get(id)!).filter(Boolean), sessionId }
}

// ─── Chats ─────────────────────────────────────────────────────────────
