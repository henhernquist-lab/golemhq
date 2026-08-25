// thought-canvas — paints a ThoughtStream as a terminal-style frame onto
// a 2D canvas, for use as a THREE.CanvasTexture on in-scene surfaces
// (monitor screen overlay, floating panel above Golem's head).
//
// Why canvas rather than drei <Html>: scene.tsx documents that
// conditionally-mounted Html fails to portal children after initial
// mount, and DOM-in-scene costs layout per frame. A CanvasTexture redraws
// only when the stream changes (poll-driven, ≥6s apart), costs nothing
// per frame, and survives every theme because the palette below is the
// room's own hardcoded hues (STATE_UI / COLORS vocabulary — no CSS var
// resolution, which THREE.Color cannot parse anyway).
//
// Pure drawing: canvas + stream in, pixels out. No React, no clock.

import type { ThoughtKind, ThoughtStream } from './thought-stream'

/** Glyph prefix per line kind — checks carry their own ✓/✗ in text. */
const GLYPH: Partial<Record<ThoughtKind, string>> = {
  task: '▸',
  run: '●',
  file: '✎',
  done: '✔',
  error: '✘',
  info: '·',
}

/** Room-palette hues (constants.ts STATE_UI / VISOR_COLORS vocabulary). */
const PALETTE: Record<ThoughtKind, string> = {
  task: '#e8eef4',
  run: '#4a9eff',
  file: '#9cc3e4',
  check: '#54e88a',
  error: '#ff6a3d',
  done: '#54e88a',
  info: '#8a93a0',
}

const BG_TOP = '#10151b'
const BG_BOTTOM = '#0a0d10'
const BORDER = 'rgba(74,158,255,0.38)'
const HEADER_TEXT = '#dbe6f0'
const DIM = '#5f6b76'
const STAMP = '#48545f'

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

function truncate(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text
  const ell = '…'
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (ctx.measureText(text.slice(0, mid) + ell).width <= maxW) lo = mid + 1
    else hi = mid
  }
  return text.slice(0, Math.max(0, lo - 1)) + ell
}

function elapsedOf(stream: ThoughtStream, nowMs: number): string | null {
  if (!stream.sinceTs || stream.state === 'failed') return null
  const start = new Date(stream.sinceTs).getTime()
  if (Number.isNaN(start)) return null
  const s = Math.max(0, Math.floor((nowMs - start) / 1000))
  const m = Math.floor(s / 60)
  return m > 0 ? `${m}:${String(s % 60).padStart(2, '0')}` : `${s}s`
}

export interface ThoughtFrameOptions {
  /** Status word overrides — defaults derive from stream.state. */
  nowMs?: number
  /**
   * Optional texture to flag once the frame is drawn — passing the
   * THREE.CanvasTexture here keeps "the raster changed" bundled with the
   * raster instead of callers reaching back into it after effects.
   */
  target?: { needsUpdate: boolean }
}

/**
 * Paints the full terminal frame. Caller owns canvas size; the layout
 * scales from it. Returns nothing.
 */
export function paintThoughtFrame(
  canvas: HTMLCanvasElement,
  stream: ThoughtStream,
  opts: ThoughtFrameOptions = {},
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const W = canvas.width
  const H = canvas.height
  const nowMs = opts.nowMs ?? Date.now()

  const u = H / 448 // unit scale relative to the design height

  // ── Backdrop ────────────────────────────────────────────────────
  ctx.clearRect(0, 0, W, H)
  const grad = ctx.createLinearGradient(0, 0, 0, H)
  grad.addColorStop(0, BG_TOP)
  grad.addColorStop(1, BG_BOTTOM)
  ctx.fillStyle = grad
  roundRect(ctx, 1.5, 1.5, W - 3, H - 3, 18 * u)
  ctx.fill()

  // Scanline texture — three faint rules, the room's CRT tell, kept
  // well below the text so legibility never pays for the vibe.
  ctx.strokeStyle = 'rgba(255,255,255,0.03)'
  ctx.lineWidth = 1
  for (let y = H * 0.33; y < H; y += H * 0.18) {
    ctx.beginPath()
    ctx.moveTo(10 * u, y)
    ctx.lineTo(W - 10 * u, y)
    ctx.stroke()
  }

  // Border
  ctx.strokeStyle = BORDER
  ctx.lineWidth = 2 * u
  roundRect(ctx, 1.5, 1.5, W - 3, H - 3, 18 * u)
  ctx.stroke()

  // ── Header ──────────────────────────────────────────────────────
  const padX = 26 * u
  let y = 44 * u

  // Status dot + word, right-aligned
  const statusColor =
    stream.state === 'failed' ? PALETTE.error : stream.state === 'validating' ? '#c9a86a' : PALETTE.run
  const elapsed = elapsedOf(stream, nowMs)
  const statusWord =
    stream.state === 'failed'
      ? 'failed'
      : `${stream.state}${elapsed ? ` · ${elapsed}` : ''}`
  ctx.font = `${26 * u}px "IBM Plex Mono", ui-monospace, monospace`
  const statusW = ctx.measureText(statusWord).width
  ctx.fillStyle = statusColor
  ctx.beginPath()
  ctx.arc(W - padX - statusW - 16 * u, y - 8 * u, 7 * u, 0, Math.PI * 2)
  ctx.fill()
  ctx.textAlign = 'right'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(statusWord, W - padX, y)

  // Agent name
  ctx.textAlign = 'left'
  ctx.fillStyle = HEADER_TEXT
  ctx.font = `700 ${30 * u}px "IBM Plex Mono", ui-monospace, monospace`
  ctx.fillText(truncate(ctx, stream.agentName.toUpperCase(), W - padX * 2 - statusW - 40 * u), padX, y)

  // Task title row
  y += 34 * u
  ctx.font = `${21 * u}px "IBM Plex Mono", ui-monospace, monospace`
  ctx.fillStyle = DIM
  ctx.fillText(truncate(ctx, stream.taskTitle ?? '—', W - padX * 2), padX, y)

  // Divider
  y += 14 * u
  ctx.strokeStyle = 'rgba(255,255,255,0.08)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(padX, y)
  ctx.lineTo(W - padX, y)
  ctx.stroke()

  // ── Rows ────────────────────────────────────────────────────────
  const rowH = 37 * u
  const stampX = padX
  const bodyX = padX + 62 * u
  y += rowH
  ctx.font = `${23 * u}px "IBM Plex Mono", ui-monospace, monospace`

  for (let i = 0; i < stream.lines.length; i++) {
    const line = stream.lines[i]
    const isLast = i === stream.lines.length - 1
    const faded = 0.45 + 0.55 * ((i + 1) / stream.lines.length)

    // Stamp column
    if (line.stamp) {
      ctx.fillStyle = STAMP
      ctx.globalAlpha = faded
      ctx.font = `${19 * u}px "IBM Plex Mono", ui-monospace, monospace`
      ctx.fillText(line.stamp, stampX, y)
      ctx.font = `${23 * u}px "IBM Plex Mono", ui-monospace, monospace`
    }

    // Kind glyph (checks carry theirs inline)
    const hasInlineGlyph = line.text.startsWith('✓') || line.text.startsWith('✗')
    const text = line.text
    let bodyX2 = bodyX
    const glyph = GLYPH[line.kind]
    if (glyph && !hasInlineGlyph) {
      ctx.globalAlpha = faded
      ctx.fillStyle = PALETTE[line.kind]
      ctx.fillText(glyph, bodyX, y)
      bodyX2 = bodyX + 30 * u
    }

    ctx.fillStyle = PALETTE[line.kind]
    ctx.globalAlpha = faded
    ctx.fillText(truncate(ctx, text, W - bodyX2 - padX - 12 * u), bodyX2, y)
    ctx.globalAlpha = 1

    // Caret rides the newest row while live
    if (isLast && stream.state !== 'failed') {
      const shown = truncate(ctx, text, W - bodyX2 - padX - 12 * u)
      const cx = bodyX2 + ctx.measureText(shown).width + 10 * u
      if (cx + 14 * u < W - padX) {
        ctx.fillStyle = '#bcd8ff'
        ctx.globalAlpha = 0.85
        ctx.fillRect(cx, y - 19 * u, 13 * u, 23 * u)
        ctx.globalAlpha = 1
      }
    }

    y += rowH
  }

  if (opts.target) opts.target.needsUpdate = true
}
