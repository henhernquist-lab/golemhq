// golem-micro-motion — pure helpers for the Room Golem's micro-animation.
//
// Audit follow-up (Subagent C): three small gaps in the current rig that
// each need only ONE line changed in character.tsx to adopt:
//
//   1. Breathing phase jumps on state change — getBreathingOffset() derives
//      from absolute scene time with a per-state SPEED multiplier, so
//      switching states rescales the sine argument mid-flight and bodyY
//      kinks before the blender catches up (small, but visible at rest).
//      BreathClock INTEGRATES phase instead, using Agent 1's own STATE_BREATH
//      rates — same amplitudes, continuous motion.
//
//   2. Emissive/root-Y easing factors are frame-rate-DEPENDENT constants
//      (0.08 / 0.12 / 0.08 per frame) while pose blending is properly
//      delta-normalized. frameBlend() gives the delta-normalized equivalent;
//      the suggested rates below reproduce today's 60fps feel.
//
//   3. Poses are state-aware but not STATION-aware: typing reads identically
//      at the desk, ops bench and forge racks (all three allow 'typing').
//      stationPoseFlavor() layers small posture deltas per (state, station).
//
// House rules honored: pure functions / closures, zero React, zero renders,
// no new color tables, no second state system — every input and output is
// typed against the existing VisualState / ActivityPose vocabulary.

import type { VisualState } from './types'
import { STATE_BREATH, type ActivityPose } from './animations'

// ── 1. Phase-continuous breathing ───────────────────────────────────

export interface BreathClock {
  /**
   * Advance the integrated breath phase and return this frame's vertical
   * offset (world units) for the given visual state. Same magnitude family
   * as getBreathingOffset(); safe to swap in place of it at character.tsx:218.
   */
  advance(delta: number, state: VisualState): number
}

/**
 * createBreathClock — breathing whose PHASE is integrated across frames, so
 * a change of state changes only the rate going forward and never rescales
 * accumulated phase. Rates/amplitudes come from STATE_BREATH (single source,
 * no duplicated tuning table).
 */
export function createBreathClock(baseSpeed: number, baseAmplitude: number): BreathClock {
  let phase = Math.random() * Math.PI * 2 // desync from other oscillators
  return {
    advance(delta, state) {
      const s = STATE_BREATH[state] ?? STATE_BREATH.idle
      phase += delta * baseSpeed * s.speed
      return Math.sin(phase) * baseAmplitude * s.amp
    },
  }
}

// ── 2. Frame-rate-independent smoothing ─────────────────────────────

/**
 * frameBlend — the exponential smoothing factor that converges identically
 * per second at ANY framerate. This is what character.tsx already uses for
 * pose blending (blendK); use it for the emissive lerps and root-Y too.
 *
 * The constants currently in character.tsx correspond to these rates at
 * 60fps: 0.08 ≈ EASE_SLOW (5.0/s), 0.12 ≈ EASE_MEDIUM (7.7/s).
 */
export function frameBlend(ratePerSecond: number, delta: number): number {
  return 1 - Math.exp(-ratePerSecond * delta)
}

/** Suggested rates matching today's per-frame constants at 60fps. */
export const EASE_SLOW = 5.0 // replaces per-frame 0.08
export const EASE_MEDIUM = 7.7 // replaces per-frame 0.12

/**
 * clampDelta — guards every useFrame against the enormous first delta a
 * backgrounded tab reports (the same guard golem-art.tsx already applies).
 * Apply to raw delta BEFORE any integration or movement math.
 */
export function clampDelta(rawDelta: number, max = 0.05): number {
  return Math.min(rawDelta, max)
}

// ── 3. Station-flavored posture deltas ──────────────────────────────

/**
 * stationPoseFlavor — small additive/posture adjustments that make the SAME
 * visual state read differently per workstation, without touching the state
 * machine or the base poses. Returns null when no flavor applies, so the
 * caller can skip entirely:
 *
 *   const flavor = stationPoseFlavor(visualState, store.character.stationId, t)
 *   if (flavor) targetPose = { ...targetPose, ...flavor }
 *
 * Applied AFTER getVisualPose() and BEFORE lerpPose(), so every transition
 * between flavored and unflavored targets still blends smoothly.
 *
 * Coverage is deliberately sparse: only combinations that actually occur
 * (STATIONS × activities) and only deltas within the house amplitude budget.
 */
export function stationPoseFlavor(
  state: VisualState,
  stationId: string | null,
  time: number,
): Partial<ActivityPose> | null {
  switch (state) {
    case 'coding':
      // Typing happens at 'desk', 'ops' and 'forge'. Ops bench: cooler,
      // upright terminal-watch posture. Forge racks: half-turned toward the
      // racks, head tipped up at the unit LEDs.
      if (stationId === 'ops') {
        return {
          bodyLeanX: -0.02,
          headX: 0.04 + 0.02 * Math.sin(time * 0.4),
          leftArmX: -0.32,
          rightArmX: -0.32,
        }
      }
      if (stationId === 'forge') {
        return {
          headY: 0.18 + 0.03 * Math.sin(time * 0.3),
          headX: -0.1,
          bodyLeanX: -0.01,
          leftArmX: -0.28,
          rightArmX: -0.5,
        }
      }
      return null
    case 'running':
      // Monitoring happens at 'monitor', 'forge', 'ops'. At the forge the
      // gaze rides UP the rack face instead of across the output wall.
      if (stationId === 'forge') {
        return {
          headY: 0.12 * Math.sin(time * 0.45),
          headX: -0.14 + 0.02 * Math.sin(time * 0.6),
        }
      }
      if (stationId === 'ops') {
        return { headX: 0.02, bodyLeanX: 0.05 }
      }
      return null
    default:
      return null
  }
}
