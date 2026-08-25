'use client'

import { useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { RotateCcw, Monitor, Server, Cpu, Eye, ArrowLeft, Terminal, Flame, ListChecks, Network, type LucideIcon } from 'lucide-react'
import Link from 'next/link'
import { GolemLogo } from '../golem-logo'
import type { RoomDefinition, FocusTarget, Activity } from './types'
import { ACTIVITY_CONFIG, STATE_UI } from './constants'
import { ACTION_ROUTES, type AtelierNavAction } from './navigation'
import type { HotspotHover } from './hotspots'
import type { GolemVisualContext } from './golem-visual-state'

interface RoomOverlayProps {
  room: RoomDefinition
  focusedTarget: string | null
  onReset: () => void
  onFocus: (target: FocusTarget) => void
  activityLabel?: Activity
  /** Object currently under the pointer — anchors the context label. */
  hovered?: HotspotHover | null
  /** Same dispatcher the 3D hotspots use — one navigation layer for both. */
  onAction: (action: AtelierNavAction, origin?: string) => void
  /** Live derived state (golem-visual-state.ts) for the status chip. */
  visual: GolemVisualContext
}

/** The four HQ surfaces reachable from the room, in object order. */
const SURFACE_ACTIONS: Array<Exclude<AtelierNavAction, 'FOCUS_AGENT'>> = [
  'OPEN_COMMAND',
  'OPEN_FORGE',
  'OPEN_MISSIONS',
  'OPEN_AGENCY',
]

const SURFACE_ICONS: Record<string, LucideIcon> = {
  OPEN_COMMAND: Terminal,
  OPEN_FORGE: Flame,
  OPEN_MISSIONS: ListChecks,
  OPEN_AGENCY: Network,
}

const TARGET_ICONS: Record<string, LucideIcon> = {
  monitor: Monitor,
  forge: Server,
  ops: Cpu,
}

/**
 * HTML overlay — sits on top of the 3D canvas (pointer-events: none on
 * the container, pointer-events: auto on interactive elements). Provides
 * the Golem HQ breadcrumb with a clean way back to the workspace, a live
 * status chip, a focus pill naming where the camera went, focus shortcuts
 * (keys 1–5, G for Golem, H/Esc home), camera reset, and the surface jump
 * row — the keyboard/no-WebGL path into the same navigation layer the
 * objects use.
 *
 * Design rules: one blur level (bg-surface-secondary/80), mono labels at
 * 9–10px, hairline borders, no glass panels, no neon. The 3D world stays
 * primary; chrome is quiet.
 */
export function RoomOverlay({ room, focusedTarget, onReset, onFocus, activityLabel, hovered, onAction, visual }: RoomOverlayProps) {
  // Control hint auto-dismisses — it's onboarding, not chrome
  const [hintVisible, setHintVisible] = useState(true)
  useEffect(() => {
    const timer = setTimeout(() => setHintVisible(false), 7000)
    return () => clearTimeout(timer)
  }, [])

  const ui = STATE_UI[visual.state] ?? STATE_UI.idle

  // ── Keyboard shortcuts — the command-center path ──────────────
  // 1–5 glide to focus targets, G to Golem, H/0 home. Guarded against
  // modifier combos and text-entry targets; Escape is handled by Scene
  // (it owns HUD state) so the two listeners never fight.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      if (e.key >= '1' && e.key <= '9') {
        const target = room.focusTargets[Number(e.key) - 1]
        if (target) onFocus(target)
        return
      }
      const k = e.key.toLowerCase()
      if (k === 'g') onAction('FOCUS_AGENT')
      else if (k === 'h' || e.key === '0') onReset()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [room.focusTargets, onFocus, onReset, onAction])

  const focusedLabel = focusedTarget
    ? room.focusTargets.find((t) => t.id === focusedTarget)?.label ?? null
    : null

  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between p-5">
      {/* ── Top bar — breadcrumb + live status ────────────────────── */}
      <div className="flex items-start justify-between gap-4">
        <div className="pointer-events-auto flex items-center gap-2">
          <Link
            href="/"
            data-testid="atelier-back-workspace"
            className="group flex items-center gap-2 rounded-lg border border-border/80 bg-surface-secondary/80 py-1 pl-2 pr-3 backdrop-blur-sm transition-colors hover:border-primary/30"
          >
            <GolemLogo size="sm" animated={false} />
            <span className="mt-px h-3 w-px bg-border" />
            <ArrowLeft className="h-3 w-3 text-muted-foreground transition-colors group-hover:text-primary" />
            <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Workspace
            </span>
          </Link>
          {/* Breadcrumb — HQ / Atelier / zone, quiet mono trail */}
          <div className="flex items-center rounded-lg border border-border/60 bg-surface-secondary/60 px-3 py-[7px] backdrop-blur-sm">
            <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground/50">HQ</span>
            <span className="mx-2 font-mono text-[9px] text-border">›</span>
            <span className="font-mono text-[10px] font-medium uppercase tracking-widest text-foreground/90">Atelier</span>
            {focusedLabel ? (
              <>
                <span className="mx-2 font-mono text-[9px] text-border">›</span>
                <span className="font-mono text-[9px] uppercase tracking-wider text-primary/80">{focusedLabel}</span>
              </>
            ) : (
              <span className="ml-2 hidden font-mono text-[9px] uppercase tracking-wider text-muted-foreground/50 sm:inline">
                {room.description}
              </span>
            )}
          </div>
        </div>

        {/* Live status chip — one glance says what Golem is doing right now */}
        <div
          data-testid="atelier-status-chip"
          title={visual.reason}
          className="pointer-events-auto flex items-center gap-2 rounded-lg border border-border/80 bg-surface-secondary/80 px-3 py-[7px] backdrop-blur-sm"
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${visual.state === 'error' ? 'animate-pulse' : ''}`}
            style={{ background: ui.dot, boxShadow: `0 0 6px ${ui.dot}` }}
          />
          <span className={`font-mono text-[10px] font-medium uppercase tracking-widest ${ui.text}`}>
            {visual.state}
          </span>
          {(visual.activeAgent || visual.currentModel) && (
            <>
              <span className="h-2.5 w-px bg-border/80" />
              <span className="max-w-[180px] truncate font-mono text-[9px] text-muted-foreground">
                {[visual.activeAgent, visual.currentModel].filter(Boolean).join(' · ')}
              </span>
            </>
          )}
          {activityLabel && activityLabel !== 'idle' && (
            <span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground/50">
              {ACTIVITY_CONFIG[activityLabel].label}
            </span>
          )}
        </div>
      </div>

      {/* ── Focus pill — names where the camera went, offers Home ─── */}
      <AnimatePresence>
        {focusedLabel && !hovered && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22 }}
            className="pointer-events-none absolute left-1/2 top-[68px] -translate-x-1/2"
          >
            <button
              onClick={onReset}
              className="pointer-events-auto flex items-center gap-2 rounded-full border border-primary/25 bg-[#0a0d0f]/75 px-3.5 py-1 backdrop-blur-sm transition-colors hover:border-primary/45"
            >
              <span className="h-1 w-1 rounded-full bg-primary/80" />
              <span className="font-mono text-[9px] uppercase tracking-widest text-foreground/85">
                viewing · {focusedLabel}
              </span>
              <span className="rounded border border-border/70 px-1 font-mono text-[8px] leading-[14px] text-muted-foreground/70">
                esc
              </span>
              <span className="font-mono text-[8px] uppercase tracking-wider text-muted-foreground/60">home</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Bottom bar — surfaces, focus targets + reset ──────────── */}
      <div className="flex items-end justify-between gap-4">
        <div className="pointer-events-auto flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            {SURFACE_ACTIONS.map((action) => {
              const route = ACTION_ROUTES[action]
              const Icon = SURFACE_ICONS[action] ?? Eye
              return (
                <button
                  key={action}
                  onClick={() => onAction(action)}
                  title={`${route.description} — ${route.href}`}
                  data-testid={`atelier-nav-${action}`}
                  className="flex items-center gap-1.5 rounded-lg border border-border/80 bg-surface-secondary/80 px-3 py-1.5 font-mono text-[10px] text-muted-foreground backdrop-blur-sm transition-all duration-200 hover:border-primary/40 hover:bg-surface-elevated/85 hover:text-primary"
                >
                  <Icon className="h-3 w-3" />
                  {route.label}
                </button>
              )
            })}
          </div>
          <div className="flex items-center gap-1.5">
            {room.focusTargets.map((target, i) => {
              const Icon = TARGET_ICONS[target.id] ?? Eye
              return (
                <button
                  key={target.id}
                  onClick={() => onFocus(target)}
                  title={`Focus ${target.label} — key ${i + 1}`}
                  className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[9px] uppercase tracking-wider backdrop-blur-sm transition-all duration-200 ${
                    focusedTarget === target.id
                      ? 'border-primary/40 bg-primary/10 text-primary'
                      : 'border-transparent bg-surface-secondary/50 text-muted-foreground/70 hover:bg-surface-secondary/80 hover:text-foreground'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  {target.label}
                  <span className="text-[8px] tabular-nums text-muted-foreground/40">{i + 1}</span>
                </button>
              )
            })}
            <button
              onClick={() => onAction('FOCUS_AGENT')}
              title="Focus Golem — key G"
              className="flex items-center gap-1.5 rounded-lg border border-transparent bg-surface-secondary/50 px-2.5 py-1 font-mono text-[9px] uppercase tracking-wider text-muted-foreground/70 backdrop-blur-sm transition-all duration-200 hover:bg-surface-secondary/80 hover:text-foreground"
            >
              Golem
              <span className="text-[8px] text-muted-foreground/40">G</span>
            </button>
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          <span className="hidden font-mono text-[8px] uppercase tracking-widest text-muted-foreground/40 md:inline">
            h home
          </span>
          <button
            onClick={onReset}
            title="Return to the establishing view — key H"
            className="flex items-center gap-1.5 rounded-lg border border-border/80 bg-surface-secondary/80 px-3 py-1.5 font-mono text-[10px] text-muted-foreground backdrop-blur-sm transition-all duration-200 hover:border-primary/40 hover:text-primary"
          >
            <RotateCcw className="h-3 w-3" />
            Reset Camera
          </button>
        </div>
      </div>

      {/* Cursor-anchored contextual label — what a click will do. Small,
          mono, near the pointer; never a billboard floating in the scene. */}
      <CursorLabel hovered={hovered} />

      {/* Control hint — screen-space pill at bottom-center, fades after a
          few seconds instead of sitting mid-scene over the desk */}
      <AnimatePresence>
        {hintVisible && !focusedTarget && !hovered && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ delay: 0.8, duration: 0.5 }}
            className="pointer-events-none absolute bottom-16 left-1/2 -translate-x-1/2"
          >
            <p className="rounded-full border border-border/70 bg-surface-secondary/80 px-4 py-1.5 font-mono text-[10px] tracking-wide text-muted-foreground backdrop-blur-sm">
              drag to orbit · scroll to zoom · click objects to open · keys 1–5 focus · g golem
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/**
 * Small label trailing the pointer over an interactive object. Fully
 * prop-driven — hotspots stream throttled pointer moves upward, so this
 * renders from coordinates and keeps no state of its own.
 */
function CursorLabel({ hovered }: { hovered?: HotspotHover | null }) {
  if (!hovered || typeof window === 'undefined') return null
  const left = Math.max(8, Math.min(hovered.x + 14, window.innerWidth - 240))
  const top = Math.min(hovered.y + 18, window.innerHeight - 48)
  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.97 }}
        transition={{ duration: 0.12 }}
        style={{ left, top }}
        className="pointer-events-none fixed z-30"
      >
        <p className="whitespace-nowrap rounded-md border border-primary/35 bg-[#0a0d0f]/90 px-2.5 py-1 font-mono text-[10px] text-foreground shadow-[0_4px_16px_rgba(0,0,0,0.5)]">
          <span className="text-primary">{ACTION_ROUTES[hovered.action].label}</span>
          <span className="ml-1.5 text-muted-foreground/80">{ACTION_ROUTES[hovered.action].description}</span>
        </p>
      </motion.div>
    </AnimatePresence>
  )
}
