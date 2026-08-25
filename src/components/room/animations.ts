import { useRef, useCallback } from 'react'
import * as THREE from 'three'
import { IDLE_TIMING, ANIM } from './constants'
import type { IdleState, Activity, VisualState } from './types'

// Re-export for backward compat — animations.ts used to own this type
export type { IdleState }

// ───────────────────────────────────────────────────────────────────
// Animations — pure functions that compute character pose parameters.
//
// Pass 3 contract: the workspace pipeline (activity-manager → room-state)
// only ever sets an (activity, stationId) pair. This module interprets
// that pair into a VisualState and produces the target pose for it.
// The character component applies the numbers each frame in useFrame —
// no animation logic lives there.
//
// House style for every state: LOW amplitude, slow frequencies, and
// per-channel lerping toward the target (see lerpPose) so states BLEND
// instead of snapping. Nothing here should ever read as goofy.
// ───────────────────────────────────────────────────────────────────

/**
 * The read side of Agent 1's visual-state contract.
 *
 *   idle        ← 'idle' / 'lookingAround'
 *   thinking    ← 'thinking' at the desk
 *   planning    ← 'thinking' at the whiteboard
 *   coding      ← 'typing'
 *   running     ← 'inspecting' (monitoring live runs)
 *   waiting     ← 'waiting'  ·  success ← 'celebrating'  ·  error ← 'error'
 */
export function getVisualState(activity: Activity, stationId: string | null): VisualState {
  switch (activity) {
    case 'walking': return 'walking'
    case 'typing': return 'coding'
    case 'thinking': return stationId === 'whiteboard' ? 'planning' : 'thinking'
    case 'inspecting': return 'running'
    case 'celebrating': return 'success'
    case 'waiting': return 'waiting'
    case 'error': return 'error'
    default: return 'idle'
  }
}

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min)
}

function pickNextState(current: IdleState): IdleState {
  const states: IdleState[] = ['typing', 'looking', 'sitting', 'standing']
  const candidates = states.filter((s) => s !== current)
  return candidates[Math.floor(Math.random() * candidates.length)]
}

export interface IdleBehaviorState {
  state: IdleState
  elapsed: number
  duration: number
}

/**
 * Legacy idle state machine — kept for backward compatibility.
 * The new activity system uses useActivityManager instead.
 */
export function useIdleBehavior() {
  const stateRef = useRef<IdleBehaviorState>({
    state: 'typing',
    elapsed: 0,
    duration: randomRange(IDLE_TIMING.typing.min, IDLE_TIMING.typing.max),
  })

  const tick = useCallback((delta: number) => {
    const s = stateRef.current
    s.elapsed += delta
    if (s.elapsed >= s.duration) {
      const next = pickNextState(s.state)
      const timing = IDLE_TIMING[next]
      stateRef.current = {
        state: next,
        elapsed: 0,
        duration: randomRange(timing.min, timing.max),
      }
    }
    return stateRef.current.state
  }, [])

  return { stateRef, tick }
}

// ── Base animation helpers ─────────────────────────────────────────

/**
 * Breathing character per visual state — speed multiplier on the base
 * oscillator plus an amplitude multiplier. Working states breathe slightly
 * faster; waiting slows way down; error is fast and shallow (tension);
 * nothing ever panting. The idle row IS the baseline.
 */
export const STATE_BREATH: Record<VisualState, { speed: number; amp: number }> = {
  idle: { speed: 0.85, amp: 1 },
  thinking: { speed: 1.0, amp: 0.9 },
  planning: { speed: 1.0, amp: 1 },
  coding: { speed: 1.05, amp: 0.75 }, // held still while focused
  running: { speed: 1.35, amp: 1.1 }, // quietly more alive
  waiting: { speed: 0.55, amp: 1.15 }, // long patient swells
  success: { speed: 1.2, amp: 1 },
  error: { speed: 1.6, amp: 0.6 }, // fast, shallow
  walking: { speed: 1.0, amp: 0.6 }, // gait owns vertical motion here
}

/** Breathing — subtle vertical oscillation of the torso. Always active. */
export function getBreathingOffset(time: number, state: VisualState = 'idle'): number {
  const s = STATE_BREATH[state] ?? STATE_BREATH.idle
  return Math.sin(time * ANIM.breathingSpeed * s.speed) * ANIM.breathingAmplitude * s.amp
}

/** Smoothed square-ish wave: dwells near ±1, eases through zero. */
function dwell(time: number, speed: number): number {
  return Math.tanh(Math.sin(time * speed) * 1.8)
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/**
 * Smooth pseudo-random wander for the gaze: two incommensurate sines
 * shaped through tanh dwell where they agree and re-anchor when they
 * disagree. Deterministic in `time`, never metronomic.
 */
function wander(time: number, speed: number): number {
  return (
    Math.tanh(Math.sin(time * speed) * 1.5 + Math.sin(time * speed * 2.63 + 1.3) * 0.75)
  )
}

/**
 * A one-shot eased window that opens once per `period` seconds: 0 outside
 * [start, start+width], easing to 1 inside. Used for RARE discrete
 * behaviors (a coding side-glance, a waiting stare out the window).
 */
function pulseWindow(time: number, period: number, start: number, width: number): number {
  const phase = ((time % period) + period) % period
  if (phase < start || phase > start + width) return 0
  const rise = smoothstep(start, start + 0.3, phase)
  const fall = 1 - smoothstep(start + width - 0.35, start + width, phase)
  return Math.min(rise, fall)
}

// ── Additive attention layer ────────────────────────────────────────

export interface GlanceMotion {
  /** Additive head yaw (radians). */
  yaw: number
  /** Additive head pitch (radians, negative = up). */
  pitch: number
}

export const NO_GLANCE: GlanceMotion = { yaw: 0, pitch: 0 }

/**
 * getGlanceMotion — the layer BETWEEN the state pose and the skeleton:
 * small, infrequent attention movements that make the head feel alive
 * without rewriting the posture. Layered ON TOP of getVisualPose() and
 * smoothed by the same delta-normalized blend, so glances ease in and
 * out instead of snapping.
 *
 * Restraint budget: |yaw| ≤ 0.13 rad (~7°), |pitch| ≤ 0.08 rad. States
 * with their own head choreography (planning sweeps, error shake)
 * deliberately get almost nothing extra here.
 */
export function getGlanceMotion(state: VisualState, time: number): GlanceMotion {
  switch (state) {
    // IDLE — unhurried looks around the room between long still stretches.
    case 'idle':
      return { yaw: wander(time, 0.1) * 0.1, pitch: wander(time, 0.073) * 0.03 }
    // THINKING — quick small saccades with a faint upward bias: eyes work,
    // body doesn't.
    case 'thinking':
      return { yaw: wander(time, 0.52) * 0.05, pitch: wander(time, 0.61) * 0.045 - 0.02 }
    // PLANNING — the pose already sweeps the board; add only a whisper of
    // vertical tracking.
    case 'planning':
      return { yaw: wander(time, 0.19) * 0.028, pitch: wander(time, 0.16) * 0.014 }
    // CODING — locked on the work, EXCEPT one brief peripheral check of the
    // side monitor roughly every 9s, then back.
    case 'coding': {
      const check = pulseWindow(time, 9, 5.6, 1.5)
      return { yaw: check * 0.12, pitch: -check * 0.018 }
    }
    // RUNNING — a steady low-amplitude read across the output wall.
    case 'running':
      return { yaw: Math.sin(time * 0.85) * 0.045, pitch: Math.sin(time * 0.5) * 0.012 }
    // WAITING — long slow drifts, and once in a while a long look up and
    // away (the patience tell), then back to level.
    case 'waiting':
      return {
        yaw: wander(time, 0.06) * 0.085,
        pitch: wander(time, 0.05) * 0.02 - pulseWindow(time, 17, 10.5, 3.2) * 0.07,
      }
    // SUCCESS / ERROR / WALKING — their envelopes own the head; add nothing.
    case 'success':
    case 'error':
    case 'walking':
      return NO_GLANCE
    default:
      return NO_GLANCE
  }
}

// ── Pose model ─────────────────────────────────────────────────────

/**
 * ActivityPose — the full set of pose parameters for a character.
 * The character component lerps its current pose toward the target
 * pose each frame for smooth transitions.
 */
export interface ActivityPose {
  /** Head rotation Y (left-right look). */
  headY: number
  /** Head rotation X (up-down tilt). Positive = looking down. */
  headX: number
  /** Head rotation Z (ear-to-shoulder roll). */
  headRoll: number
  /** Left arm rotation X. */
  leftArmX: number
  /** Right arm rotation X. */
  rightArmX: number
  /** Left arm rotation Z (out to side). */
  leftArmZ: number
  /** Right arm rotation Z (out to side). */
  rightArmZ: number
  /** Left arm rotation Y (reach direction). */
  leftArmY: number
  /** Right arm rotation Y (reach direction). */
  rightArmY: number
  /** Body Y offset (sitting lowers, celebrating bounces). */
  bodyY: number
  /** Whether legs are visible (false when sitting). */
  legsVisible: boolean
  /** Left leg rotation X (for walking swing). */
  leftLegX: number
  /** Right leg rotation X (for walking swing). */
  rightLegX: number
  /** Body lean X (forward/back). */
  bodyLeanX: number
}

/** The resting/neutral pose — all values at default. */
export const NEUTRAL_POSE: ActivityPose = {
  headY: 0,
  headX: 0,
  headRoll: 0,
  leftArmX: 0.05,
  rightArmX: 0.05,
  leftArmZ: 0,
  rightArmZ: 0,
  leftArmY: 0,
  rightArmY: 0,
  // Seated baseline: pelvis rests ON the chair seat (surface ≈ 0.70),
  // the eyeline meets the monitor array at ~1.9, and forward-rotated
  // arms bring the hands to keyboard height (~1.0). The old −0.15 sat
  // the figure INSIDE the chair with his eyes below the screens.
  bodyY: 0.12,
  legsVisible: false,
  leftLegX: 0,
  rightLegX: 0,
  bodyLeanX: 0,
}

/**
 * Compute the target pose for a visual state.
 *
 * `time` is the scene clock (drives loops); `elapsedInState` is seconds
 * since the state began (drives one-shot envelopes like the success nod).
 */
export function getVisualPose(state: VisualState, time: number, elapsedInState: number): ActivityPose {
  switch (state) {
    /**
     * IDLE — seated at the desk, at ease. Slow gaze drift, a rare head
     * dip (top of a slow sine crossing threshold), gentle arm drift and
     * weight shift. The baseline every other state is measured against.
     */
    case 'idle': {
      const look = Math.sin(time * 0.15) * 0.06
      const dip = Math.max(0, Math.sin(time * 0.17) - 0.88) * 0.8
      const armDrift = Math.sin(time * 0.35) * 0.05
      return {
        ...NEUTRAL_POSE,
        headY: look,
        headX: dip,
        headRoll: Math.sin(time * 0.13 + 1) * 0.03,
        leftArmX: 0.12 + armDrift,
        rightArmX: 0.12 - armDrift,
        leftArmZ: 0.06 + Math.sin(time * 0.5) * 0.02,
        rightArmZ: -0.06 - Math.sin(time * 0.5) * 0.02,
        bodyLeanX: Math.sin(time * 0.24) * 0.015,
      }
    }

    /**
     * THINKING — seated, gaze lifted off the screen, cycling attention
     * between two points with micro-nods. One hand comes up toward the
     * chin; the other stays rested. Quietly occupied, not theatrical.
     */
    case 'thinking': {
      const gaze = Math.sin(time * 0.23)
      const microNod = Math.max(0, Math.sin(time * 0.5) - 0.93) * 0.35
      return {
        ...NEUTRAL_POSE,
        headY: gaze * 0.1,
        headX: -0.16 + 0.04 * Math.sin(time * 0.31) + microNod,
        headRoll: 0.05 + 0.04 * Math.sin(time * 0.19),
        rightArmX: -1.02,
        rightArmY: 0.25,
        rightArmZ: 0.14,
        leftArmX: 0.08,
        leftArmZ: 0.05,
        bodyLeanX: -0.01,
      }
    }

    /**
     * PLANNING — standing at the mission board. One arm raised toward
     * the board tracing content; the head sweeps the columns and DWELLS
     * at the edges (smoothed square wave, no metronome panning). Slight
     * lean back to take in the whole board.
     */
    case 'planning': {
      const scan = dwell(time, 0.35) * 0.22
      return {
        ...NEUTRAL_POSE,
        headY: scan,
        headX: -0.06,
        headRoll: 0.02 * Math.sin(time * 0.27),
        rightArmX: -0.95,
        rightArmY: 0.15,
        rightArmZ: 0.08,
        leftArmX: -0.15,
        leftArmZ: 0.18,
        bodyY: 0,
        legsVisible: true,
        bodyLeanX: -0.02 + 0.012 * Math.sin(time * 0.4),
      }
    }

    /**
     * CODING — seated, focused on the screen. Types in BURSTS (a slow
     * gate opens and closes), hands hovering during pauses while the
     * head lifts slightly to re-read — then back down. Forward lean.
     */
    case 'coding': {
      const gate = smoothstep(-0.25, 0.35, Math.sin(time * ANIM.typingBurstCycle))
      const type = Math.sin(time * ANIM.typingSpeed * 1.25) * 0.02 * gate
      return {
        ...NEUTRAL_POSE,
        headY: 0.04 * Math.sin(time * 0.9) * gate + 0.03 * Math.sin(time * 0.21),
        headX: 0.13 - 0.05 * (1 - gate),
        headRoll: 0.015 * Math.sin(time * 0.5),
        leftArmX: -0.45 - 0.17 * gate + type,
        rightArmX: -0.45 - 0.17 * gate - type,
        leftArmZ: -(0.08 + 0.04 * gate),
        rightArmZ: 0.08 + 0.04 * gate,
        bodyY: 0.12 + 0.006 * Math.sin(time * 1.7) * gate,
        legsVisible: false,
        bodyLeanX: 0.02 + 0.07 * gate,
      }
    }

    /**
     * RUNNING — standing at the monitor wall watching live agents work:
     * leaned in, hands clasped behind the back, head scanning the output
     * with a faster engaged bob than idle. Busy without fidgeting.
     */
    case 'running': {
      return {
        ...NEUTRAL_POSE,
        headY: 0.08 * dwell(time, 0.55),
        headX: 0.12,
        headRoll: 0.015 * Math.sin(time * 0.6),
        leftArmX: 0.22,
        rightArmX: 0.22,
        leftArmZ: 0.14 + Math.sin(time * ANIM.runningBobSpeed) * 0.02,
        rightArmZ: -0.14 - Math.sin(time * ANIM.runningBobSpeed) * 0.02,
        bodyY: 0.009 * Math.sin(time * ANIM.runningBobSpeed),
        legsVisible: true,
        bodyLeanX: 0.11,
      }
    }

    /**
     * WAITING — seated, activity turned DOWN: reclined a touch, arms
     * resting, gaze level with only rare slow dips. The visor dims
     * (emissive side); the body shows patience, not boredom.
     */
    case 'waiting': {
      const slowDip = Math.max(0, Math.sin(time * 0.17) - 0.9) * 0.4
      return {
        ...NEUTRAL_POSE,
        headY: 0.03 * Math.sin(time * 0.11),
        headX: 0.05 + slowDip,
        headRoll: 0.01 * Math.sin(time * 0.09),
        leftArmX: 0.07,
        rightArmX: 0.07,
        leftArmZ: 0.05,
        rightArmZ: -0.05,
        bodyY: 0.105, // a touch lower than neutral — settled, patient
        legsVisible: false,
        bodyLeanX: -0.03,
      }
    }

    /**
     * SUCCESS — brief and contained: arms rise partway over ~0.5s, one
     * small nod, a light bounce on the feet, everything settling while
     * the emissive flash decays (envelope handled by the emissive driver).
     */
    case 'success': {
      const rise = smoothstep(0, 0.5, elapsedInState)
      const nod = Math.sin(Math.min(elapsedInState * 2.6, Math.PI)) * 0.14
      return {
        ...NEUTRAL_POSE,
        headX: -0.08 * rise + nod,
        leftArmX: -(0.35 + 1.05 * rise),
        rightArmX: -(0.35 + 1.05 * rise),
        leftArmZ: 0.12 + 0.2 * rise,
        rightArmZ: -(0.12 + 0.2 * rise),
        bodyY: 0.02 * Math.sin(time * 3.2) * rise,
        legsVisible: true,
        bodyLeanX: 0,
      }
    }

    /**
     * ERROR — restrained warning: hung head with a slow small shake,
     * drooped arms, slight slump. Unmistakably wrong without flailing;
     * the amber/red emissive pulse carries the urgency.
     */
    case 'error': {
      const shake = Math.sin(time * 1.7) * 0.045
      return {
        ...NEUTRAL_POSE,
        headY: shake,
        headX: 0.34,
        headRoll: 0.04 * Math.sin(time * 0.5),
        leftArmX: 0.24,
        rightArmX: 0.24,
        leftArmZ: 0.2,
        rightArmZ: -0.2,
        bodyY: 0.08, // slumped lowest of the seated states
        legsVisible: false,
        bodyLeanX: 0.08,
      }
    }

    case 'walking': {
      // Owned by walking-controller's getWalkingAnimation; the character
      // builds this branch itself. Fallback only — shouldn't normally hit.
      return {
        ...NEUTRAL_POSE,
        bodyY: 0,
        legsVisible: true,
        leftArmX: 0.1,
        rightArmX: 0.1,
      }
    }

    default:
      return NEUTRAL_POSE
  }
}

/**
 * toStandingPose — convert a pose from the seated baseline to standing.
 *
 * The base poses are authored seated (the hero owns the desk chair). Crew
 * figures stand on the open floor, so a crew figure applies this AFTER
 * getVisualPose(): legs deploy and the seat lift is removed while every
 * oscillation (breath bob, lean, arm motion) is preserved. The result is
 * "standing at a work bench", not a new state machine.
 */
export function toStandingPose(pose: ActivityPose): ActivityPose {
  return {
    ...pose,
    legsVisible: true,
    // Keep only the dynamic component of bodyY (bobs/bounce), drop the
    // seated lift (~0.12) and slumps below zero clamp to level ground.
    bodyY: Math.max(0, pose.bodyY - 0.12),
  }
}

/**
 * Lerp a pose toward a target pose. Used each frame for smooth transitions.
 */
export function lerpPose(current: ActivityPose, target: ActivityPose, factor: number): ActivityPose {
  const lerp = (a: number, b: number) => a + (b - a) * factor
  return {
    headY: lerp(current.headY, target.headY),
    headX: lerp(current.headX, target.headX),
    headRoll: lerp(current.headRoll, target.headRoll),
    leftArmX: lerp(current.leftArmX, target.leftArmX),
    rightArmX: lerp(current.rightArmX, target.rightArmX),
    leftArmZ: lerp(current.leftArmZ, target.leftArmZ),
    rightArmZ: lerp(current.rightArmZ, target.rightArmZ),
    leftArmY: lerp(current.leftArmY, target.leftArmY),
    rightArmY: lerp(current.rightArmY, target.rightArmY),
    bodyY: lerp(current.bodyY, target.bodyY),
    legsVisible: target.legsVisible, // boolean — snap, don't lerp
    leftLegX: lerp(current.leftLegX, target.leftLegX),
    rightLegX: lerp(current.rightLegX, target.rightLegX),
    bodyLeanX: lerp(current.bodyLeanX, target.bodyLeanX),
  }
}

/** Smooth lerp utility for camera transitions. */
export function lerpVector3(
  current: THREE.Vector3,
  target: THREE.Vector3,
  factor: number,
): THREE.Vector3 {
  current.lerp(target, factor)
  return current
}
