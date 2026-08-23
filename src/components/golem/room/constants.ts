import type { RoomDefinition, RoomRegistry, Position, Activity, ActivityConfig, Station, RoomEventType } from './types'

// ───────────────────────────────────────────────────────────────────
// The Room — constants
// ───────────────────────────────────────────────────────────────────

/** Golem's brand colors mapped to 3D-friendly hex values.
 *
 * Albedos are deliberately lifted well above the CSS token values —
 * meshStandardMaterial only reflects what its color allows, so
 * near-black (#0d–#26) surfaces stay invisible no matter how strong
 * the lights are. Dark graphite with a green-cool undertone reads as
 * "dark premium" once lit; the raw token hexes read as a void.
 */
export const COLORS = {
  // Surfaces — dark graphite, subtle green-cool undertone
  floor: '#242a27',
  wallBack: '#2a3033',
  wallLeft: '#262c2f',
  wallRight: '#262c2f',
  ceiling: '#1c2124',

  // Furniture — mid graphite so the desk reads as an object, not a shadow
  desk: '#31373b',
  deskTop: '#3e454a',
  chair: '#2e3438',
  chairSeat: '#3a4145',

  // Accent — Golem green
  primary: '#3a9e60',
  primaryDim: '#2d7a4a',
  primaryGlow: '#00ff66',

  // Monitor — cool screen glow
  monitorScreen: '#0d2233',
  monitorGlow: '#3a7ab8',
  monitorFrame: '#282d31',

  // Character — differentiated materials so Golem reads as a designed figure,
  // not a monochrome blank. Teal-slate body against a bright silver head keeps
  // the character the clear focal point under the warm key + green accent
  // lights, while green stays an ACCENT only (visor + chest stripe).
  characterBody: '#3f6f7e',   // torso — saturated teal-slate
  characterLimb: '#33565f',   // arms / legs — darker teal, distinct from torso
  characterJoint: '#294048',  // hands / joints — deep teal
  characterHead: '#c3cace',   // head — bright silver so the visor green pops
  characterAccent: '#3a9e60', // green accent — visor + stripe only

  // Lighting
  ambientColor: '#dfe8ee',
  directionalColor: '#fff4e0',
  accentLightColor: '#3a9e60',
  monitorLightColor: '#4a9eff',
  lampLightColor: '#ffc97a',

  // New furniture
  whiteboard: '#2c3236',
  whiteboardSurface: '#d9dde0',
  coffeeMachine: '#2e3337',
  coffeeMachineTop: '#3b4145',
  window: '#10263c',
  windowFrame: '#2a2f33',
  keyboardLed: '#3a9e60',
  deskLamp: '#2e3337',
  deskLampHead: '#3b4145',

  // Props
  rug: '#2b342e',
  plantPot: '#33393d',
  plantFoliage: '#3f7a52',
  shelf: '#333a3f',
  shelfItem: '#42494f',
  posterFrame: '#2c3236',
  posterArt: '#16281e',
} as const

/** Room dimensions in world units. */
export const ROOM_DIMS = {
  width: 12,
  depth: 10,
  height: 5,
  wallThickness: 0.2,
} as const

/** Camera defaults — third-person isometric, framed on the workstation. */
export const CAMERA_DEFAULTS = {
  position: [6.2, 4.6, 6.6] as Position,
  target: [0, 1.1, -0.6] as Position,
  minDistance: 3,
  maxDistance: 13,
  maxPolarAngle: Math.PI / 2.1,
  minPolarAngle: Math.PI / 6,
  /** Lerp factor for smooth camera transitions. */
  focusLerp: 0.05,
  /** Lerp factor for reset transitions. */
  resetLerp: 0.06,
  /** Idle camera sway amplitude (world units). */
  swayAmplitude: 0.15,
  /** Idle camera sway speed. */
  swaySpeed: 0.3,
  /** Follow lerp factor when tracking a character. */
  followLerp: 0.03,
} as const

// ── Activity System ────────────────────────────────────────────────

/** Configuration for each activity. */
export const ACTIVITY_CONFIG: Record<Activity, ActivityConfig> = {
  idle: {
    duration: { min: 5, max: 10 },
    label: 'Idle',
    standing: false,
  },
  typing: {
    duration: { min: 8, max: 16 },
    label: 'Editing…',
    station: 'desk',
    standing: false,
  },
  thinking: {
    duration: { min: 4, max: 8 },
    label: 'Thinking…',
    station: 'whiteboard',
    standing: true,
  },
  walking: {
    duration: { min: 2, max: 5 },
    label: '',
    standing: true,
  },
  inspecting: {
    duration: { min: 3, max: 6 },
    label: 'Inspecting…',
    station: 'monitor',
    standing: true,
  },
  waiting: {
    duration: { min: 4, max: 8 },
    label: 'Waiting…',
    standing: false,
  },
  celebrating: {
    duration: { min: 2, max: 4 },
    label: 'Done!',
    standing: true,
  },
  lookingAround: {
    duration: { min: 2, max: 5 },
    label: '',
    standing: true,
  },
  error: {
    duration: { min: 10, max: 15 },
    label: 'Stuck',
    station: 'desk',
    standing: false,
  },
}

/**
 * Visor emissive color per activity — the character's "eye" reads its
 * state at a glance: green = idle/ready, blue-white = working,
 * amber = error (the material also pulse-flashes toward red in error).
 */
export const VISOR_COLORS: Record<Activity, string> = {
  idle: '#3a9e60',
  waiting: '#3a9e60',
  lookingAround: '#3a9e60',
  celebrating: '#3a9e60',
  walking: '#3a9e60',
  typing: '#bcd8ff',
  thinking: '#bcd8ff',
  inspecting: '#bcd8ff',
  error: '#ff9a3d',
}

/**
 * Maps REAL Golem worker activity (idle | working | validating | error)
 * onto the Room's animation activity. The Room's animation vocabulary is
 * the original set (idle/typing/thinking/inspecting/error/…); the Golem
 * surface vocabulary is the real one. This is the only translation layer
 * between the two — everything else consumes WorkerState directly.
 */
export const GOLEM_ACTIVITY_MAP: Record<string, { activity: Activity; station?: string }> = {
  idle: { activity: 'idle', station: 'desk' },
  working: { activity: 'typing', station: 'desk' },
  validating: { activity: 'inspecting', station: 'monitor' },
  error: { activity: 'error', station: 'desk' },
}

/** Where each agent layer naturally works when its activity has no explicit station. */
export const LAYER_STATION: Record<1 | 2 | 3, string> = {
  1: 'whiteboard', // orchestrators plan
  2: 'desk', // builders edit
  3: 'monitor', // validators inspect
}

/**
 * Kept for backward-compat with any code that still references the old
 * Enry surface event map. The Room no longer dispatches these — real Golem
 * state flows through GOLEM_ACTIVITY_MAP instead — but the symbol stays so
 * nothing imports a deleted export.
 */
export const EVENT_ACTIVITY_MAP: Record<string, { activity: Activity; station?: string }> = {
  'system.idle': { activity: 'idle', station: 'desk' },
  'system.error': { activity: 'error', station: 'desk' },
}

/** Idle behavior timing (seconds for each state before cycling). */
export const IDLE_TIMING = {
  typing: { min: 4, max: 8 },
  looking: { min: 2, max: 4 },
  sitting: { min: 6, max: 12 },
  standing: { min: 3, max: 6 },
} as const

// ── Walking System ─────────────────────────────────────────────────

export const WALKING = {
  /** Character movement speed in world units per second. */
  speed: 1.2,
  /** Rotation lerp factor — how fast the character turns to face destination. */
  rotationLerp: 0.08,
  /** Position lerp factor for smooth movement. */
  positionLerp: 0.1,
  /** Distance threshold to consider "arrived" at a destination. */
  arrivalThreshold: 0.08,
  /** Pause duration after arriving before transitioning to next activity. */
  arrivalPause: 0.5,
  /** Leg swing amplitude when walking. */
  legSwingAmplitude: 0.3,
  /** Leg swing speed when walking. */
  legSwingSpeed: 6,
  /** Arm swing amplitude when walking. */
  armSwingAmplitude: 0.25,
  /** Arm swing speed when walking. */
  armSwingSpeed: 6,
  /** Body bob amplitude when walking. */
  bodyBobAmplitude: 0.03,
  /** Body bob speed when walking. */
  bodyBobSpeed: 6,
} as const

// ── Station Definitions ────────────────────────────────────────────

/** Stations in the office room. */
export const STATIONS: Station[] = [
  {
    id: 'desk',
    label: 'Desk',
    position: [0, 0, -1.5],
    rotationY: 0,
    activities: ['typing', 'waiting', 'celebrating', 'idle'],
    standPosition: [0, 0, -0.2],
  },
  {
    id: 'monitor',
    label: 'Monitor',
    position: [0, 1.1, -2.3],
    rotationY: 0,
    activities: ['inspecting', 'lookingAround'],
    standPosition: [0, 0, -0.8],
  },
  {
    id: 'whiteboard',
    label: 'Whiteboard',
    position: [-3.5, 0, -3.5],
    rotationY: Math.PI / 4,
    activities: ['thinking', 'lookingAround'],
    standPosition: [-2.5, 0, -2.8],
  },
  {
    id: 'coffee',
    label: 'Coffee Machine',
    position: [4, 0, -3],
    rotationY: -Math.PI / 3,
    activities: ['waiting', 'lookingAround'],
    standPosition: [3.2, 0, -2.3],
  },
  {
    id: 'window',
    label: 'Window',
    position: [5.5, 2, 0],
    rotationY: -Math.PI / 2,
    activities: ['thinking', 'lookingAround', 'idle'],
    standPosition: [4.5, 0, 0],
  },
]

// ── The Office Room ────────────────────────────────────────────────

/** The office room — the first and currently only room. */
export const OFFICE_ROOM: RoomDefinition = {
  id: 'office',
  name: 'Golem Headquarters',
  description: 'The main office where Golem works',
  cameraInitial: CAMERA_DEFAULTS.position,
  cameraTarget: CAMERA_DEFAULTS.target,
  focusTargets: [
    {
      id: 'main-desk',
      label: 'Main Desk',
      position: [0, 1.2, -1],
      distance: 5,
    },
    {
      id: 'monitor',
      label: 'Monitor',
      position: [0, 1.5, -2],
      distance: 3,
    },
    {
      id: 'whiteboard',
      label: 'Whiteboard',
      position: [-3.5, 1.5, -3.5],
      distance: 4,
    },
  ],
  characterSpawn: [0, 0, -0.2],
  ambientIntensity: 0.7,
  accentColor: COLORS.primary,
  stations: STATIONS,
}

/** Room registry — today just the office. Future: Drive, Cruise, Chat, etc. */
export const ROOMS: RoomRegistry = {
  office: OFFICE_ROOM,
}

/**
 * Spawn positions for the multi-worker layout. One slot per real Golem
 * agent; the Scene places worker[i] at WORKER_GRID[i % len]. The grid is a
 * loose arc across the office floor so several characters read as a busy HQ
 * rather than overlapping at the desk. Coordinates are world units.
 */
export const WORKER_GRID: Position[] = [
  [0, 0, -0.2], // desk (primary worker)
  [-2.4, 0, 0.6],
  [2.4, 0, 0.6],
  [-3.2, 0, 2.2],
  [3.2, 0, 2.2],
  [0, 0, 2.6],
  [-1.6, 0, -2.4],
  [1.6, 0, -2.4],
  [-3.6, 0, -1.2],
  [3.6, 0, -1.2],
]

// ── Animation Parameters ───────────────────────────────────────────

export const ANIM = {
  breathingAmplitude: 0.02,
  breathingSpeed: 0.8,
  typingSpeed: 6,
  lookAroundSpeed: 0.5,
  lookAroundAmplitude: 0.15,
  monitorPulseSpeed: 1.2,
  monitorPulseAmplitude: 0.15,
  // Activity-specific
  thinkingHeadTilt: 0.15,
  thinkingPaceSpeed: 0.8,
  inspectingLean: 0.1,
  celebratingBounceAmplitude: 0.08,
  celebratingBounceSpeed: 4,
  // Transition
  transitionSpeed: 3, // higher = faster blend
  // Environment
  dustParticleCount: 40,
  dustMaxHeight: 3.5,
  dustDriftSpeed: 0.3,
  dustDriftAmplitude: 0.4,
  keyboardLedPulseSpeed: 2.5,
  keyboardLedPulseAmplitude: 0.3,
  lampGlowSpeed: 0.6,
  lampGlowAmplitude: 0.08,
  monitorFlickerChance: 0.003,
  monitorFlickerDuration: 0.1,
  windowLightIntensity: 0.55,
  windowLightColor: '#5a8ec4',
} as const
