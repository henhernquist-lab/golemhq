// character-resources — GPU resources shared across every Golem figure.
//
// Rendering one Golem is cheap; rendering seventeen is not, unless the
// geometry and the static (non-emissive) materials are SINGLETONS. This
// module owns exactly one instance of each so N figures cost N transforms,
// not N buffers. Emissive materials (visor/stripe/spark/back-core) stay
// per-instance in character.tsx — they are driven independently per figure.
//
// It also owns the deterministic per-figure VARIANT: tiny proportion deltas
// and an oscillator phase offset so a room of bodies never reads as a row
// of clones. Hash-seeded, no randomness at runtime, no per-agent lore —
// two figures with the same seed are identical by construction.

import * as THREE from 'three'
import { COLORS } from './constants'

// ── Shared geometries ───────────────────────────────────────────────
// One entry per shape the figure is built from. Args mirror the original
// inline <boxGeometry args={...}> declarations exactly (except the status
// lamp sizes, which were enlarged for at-distance legibility — see the
// character's history for the before values).

function g<T extends THREE.BufferGeometry>(geo: T): T {
  geo.name = ''
  return geo
}

let cache: {
  pelvis: THREE.BoxGeometry
  waist: THREE.CylinderGeometry
  lowerTorso: THREE.CapsuleGeometry
  chest: THREE.CapsuleGeometry
  yoke: THREE.BoxGeometry
  shoulderCap: THREE.SphereGeometry
  chestPlate: THREE.BoxGeometry
  stripe: THREE.BoxGeometry
  spark: THREE.CylinderGeometry
  backCore: THREE.BoxGeometry
  coreLamp: THREE.PlaneGeometry
  neck: THREE.CylinderGeometry
  skull: THREE.SphereGeometry
  brow: THREE.SphereGeometry
  visor: THREE.SphereGeometry
  earPod: THREE.CylinderGeometry
  armShoulder: THREE.SphereGeometry
  upperArm: THREE.CapsuleGeometry
  elbow: THREE.SphereGeometry
  foreArm: THREE.CapsuleGeometry
  wristRing: THREE.CylinderGeometry
  hand: THREE.BoxGeometry
  thigh: THREE.CapsuleGeometry
  knee: THREE.SphereGeometry
  shin: THREE.CapsuleGeometry
  foot: THREE.BoxGeometry
} | null = null

/** Lazily-built singleton geometry set — safe to call during render. */
export function golemGeometries() {
  if (cache) return cache
  cache = {
    pelvis: g(new THREE.BoxGeometry(0.44, 0.26, 0.34)),
    waist: g(new THREE.CylinderGeometry(0.21, 0.23, 0.12, 16)),
    lowerTorso: g(new THREE.CapsuleGeometry(0.27, 0.2, 8, 16)),
    chest: g(new THREE.CapsuleGeometry(0.34, 0.32, 8, 16)),
    yoke: g(new THREE.BoxGeometry(0.88, 0.11, 0.3)),
    shoulderCap: g(new THREE.SphereGeometry(0.125, 16, 12)),
    chestPlate: g(new THREE.BoxGeometry(0.44, 0.3, 0.09)),
    stripe: g(new THREE.BoxGeometry(0.4, 0.034, 0.02)),
    spark: g(new THREE.CylinderGeometry(0.034, 0.034, 0.016, 12)),
    backCore: g(new THREE.BoxGeometry(0.18, 0.13, 0.06)),
    coreLamp: g(new THREE.PlaneGeometry(0.15, 0.036)),
    neck: g(new THREE.CylinderGeometry(0.07, 0.095, 0.12, 12)),
    skull: g(new THREE.SphereGeometry(0.27, 28, 24)),
    brow: g(new THREE.SphereGeometry(0.275, 24, 12, Math.PI / 4, Math.PI / 2, 0.98, 0.16)),
    // Visor band widened vs the original (theta 1.14/0.46 → 1.08/0.60):
    // the emissive arc is the primary state carrier across the room.
    visor: g(new THREE.SphereGeometry(0.282, 24, 16, Math.PI / 4, Math.PI / 2, 1.08, 0.6)),
    earPod: g(new THREE.CylinderGeometry(0.055, 0.055, 0.035, 14)),
    armShoulder: g(new THREE.SphereGeometry(0.115, 14, 14)),
    upperArm: g(new THREE.CapsuleGeometry(0.068, 0.2, 6, 12)),
    elbow: g(new THREE.SphereGeometry(0.066, 12, 12)),
    foreArm: g(new THREE.CapsuleGeometry(0.058, 0.2, 6, 12)),
    wristRing: g(new THREE.CylinderGeometry(0.052, 0.055, 0.03, 12)),
    hand: g(new THREE.BoxGeometry(0.082, 0.1, 0.068)),
    thigh: g(new THREE.CapsuleGeometry(0.1, 0.22, 6, 12)),
    knee: g(new THREE.SphereGeometry(0.085, 12, 12)),
    shin: g(new THREE.CapsuleGeometry(0.078, 0.22, 6, 12)),
    foot: g(new THREE.BoxGeometry(0.145, 0.055, 0.23)),
  }
  return cache
}

// ── Shared static materials ─────────────────────────────────────────
// Albedo/roughness/metalness only — nothing writes to these at runtime.
// Emissive materials are NOT here; they are per-figure state.

interface GolemMaterials {
  body: THREE.MeshStandardMaterial
  shell: THREE.MeshStandardMaterial
  limb: THREE.MeshStandardMaterial
  joint: THREE.MeshStandardMaterial
  trim: THREE.MeshStandardMaterial
  /** Trim at DoubleSide for the brow ridge shell segment. */
  browTrim: THREE.MeshStandardMaterial
  head: THREE.MeshStandardMaterial
}

let matCache: GolemMaterials | null = null

/** Lazily-built singleton static materials — safe to call during render. */
export function golemMaterials(): GolemMaterials {
  if (matCache) return matCache
  matCache = {
    body: new THREE.MeshStandardMaterial({ color: COLORS.characterBody, roughness: 0.45, metalness: 0.2 }),
    shell: new THREE.MeshStandardMaterial({ color: COLORS.characterShell, roughness: 0.4, metalness: 0.3 }),
    limb: new THREE.MeshStandardMaterial({ color: COLORS.characterLimb, roughness: 0.55, metalness: 0.12 }),
    joint: new THREE.MeshStandardMaterial({ color: COLORS.characterJoint, roughness: 0.5, metalness: 0.3 }),
    trim: new THREE.MeshStandardMaterial({ color: COLORS.characterTrim, roughness: 0.5, metalness: 0.35 }),
    browTrim: new THREE.MeshStandardMaterial({
      color: COLORS.characterTrim, roughness: 0.45, metalness: 0.55, side: THREE.DoubleSide,
    }),
    head: new THREE.MeshStandardMaterial({
      color: COLORS.characterHead, roughness: 0.3, metalness: 0.8, envMapIntensity: 1.15,
    }),
  }
  return matCache
}

// ── Deterministic per-figure variation ──────────────────────────────

export interface GolemVariant {
  /** Uniform whole-body scale. Subtle: ±5%. */
  stature: number
  /** Head size relative to body — the strongest identity cue at distance. */
  headScale: number
  /** Lateral limb offset multiplier (stance width). */
  stance: number
  /** Phase offset (radians) applied to every time-based oscillator. */
  phase: number
  /** Tiny resting forward-lean bias. Keeps stances from equalizing. */
  leanBias: number
}

/** The hero Golem — no variation applied. */
export const HERO_VARIANT: GolemVariant = {
  stature: 1,
  headScale: 1,
  stance: 1,
  phase: 0,
  leanBias: 0,
}

/** Clamp helper with the variation budget in one place. */
function hashUnit(seed: string): number {
  // FNV-1a — short, stable, well-distributed for names.
  let h = 0x811c9dc5
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0) / 0xffffffff
}

/**
 * agentVariant — deterministic subtle differentiation for a figure.
 * Same seed → same variant, forever, on every machine. Ranges are
 * deliberately narrow: readable as "different people", never as
 * "different species", and carrying no implied personality.
 */
export function agentVariant(seed: string): GolemVariant {
  const a = hashUnit(seed)
  const b = hashUnit(seed + '\u0001')
  const c = hashUnit(seed + '\u0002')
  const d = hashUnit(seed + '\u0003')
  return {
    stature: 0.95 + a * 0.1, // 0.95 – 1.05
    headScale: 0.93 + b * 0.14, // 0.93 – 1.07
    stance: 0.9 + c * 0.22, // 0.90 – 1.12
    phase: d * Math.PI * 2,
    leanBias: (hashUnit(seed + '\u0004') - 0.5) * 0.02, // ∓0.01
  }
}
