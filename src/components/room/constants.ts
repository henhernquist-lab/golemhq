import type { RoomDefinition, RoomRegistry, Position, Activity, ActivityConfig, Station, RoomEventType, VisualState } from './types'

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
  characterBody: '#3f6f7e',   // torso — saturated teal-slate satin shell
  characterShell: '#48798a',  // upper chest / shoulder caps — lighter shell tone
  characterLimb: '#33565f',   // arms / legs — darker teal, distinct from torso
  characterJoint: '#294048',  // hands / joints — deep teal metal
  characterTrim: '#23292d',   // waist band, forearm rings, under-suit graphite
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

  // Forge / ops zones
  forgeRack: '#25292d',
  forgeRackUnit: '#2e3438',
  forgeLedAmber: '#c98a3d',
  baseboard: '#1e2326',

  // ── Material families (pass 2) ─────────────────────────────────
  // Distinct treatments so surfaces read as different MATERIALS, not
  // one gray blob: painted steel vs brushed aluminum vs warm wood vs
  // matte plastic vs ceramic vs fabric. Metalness only pays off here
  // because the scene carries a dim static IBL (<Environment> in
  // scene.tsx) — bare metals would read black without it.
  steelPainted: '#3d444a',    // desk legs, rack bodies — satin paint
  aluminum: '#8f979e',        // monitor frames, tower, duct caps
  aluDark: '#586066',         // cable spine, window frame, trims
  walnut: '#57493a',          // primary desktop, sill — warm laminate
  laminate: '#474e54',        // ops bench top — cooler, zone separation
  plasticMatte: '#2b3135',    // keyboard, power strip, headset
  ceramic: '#bcc2c7',         // mug, cups — small bright accents
  seamDark: '#1d2225',        // floor tile grooves
  panelFabric: '#2e373b',     // acoustic wall panels
  noteAmber: '#c9a86a',       // whiteboard sticky notes (matte, not neon)
  noteBlue: '#7fa3b8',
  noteGreen: '#8fae7f',
  noteRose: '#b88a7a',

  // Atmosphere
  dustColor: '#b9c6cf',       // neutral motes — NOT green sparkles
  shaftColor: '#7fb0dd',      // window light-shaft tint
} as const

/** Room dimensions in world units. */
export const ROOM_DIMS = {
  width: 13,
  depth: 9,
  height: 4.6,
  wallThickness: 0.2,
} as const

/**
 * Zone layout — the room is organized as an AI operations HQ with six
 * purposeful zones instead of scattered props:
 *
 *   BACK WALL   primary workstation (the anchor) + poster
 *   LEFT WALL   mission planning (whiteboard) + personal shelf
 *   RIGHT WALL  forge racks (back corner) → ops bench under the window
 *   FRONT LEFT  break/environment corner (coffee + plant)
 *   CENTER      open circulation floor, rug under the workstation zone
 *
 * Furniture reads its transforms from here so geometry and the station
 * definitions below can never drift apart.
 */
export const LAYOUT = {
  desk: { position: [-1.4, 0, -3.45] as Position },
  monitorArray: { position: [-1.4, 0, -3.95] as Position },
  chair: { position: [-1.4, 0, -2.35] as Position },
  whiteboard: { position: [-6.36, 0, -0.6] as Position, rotationY: Math.PI / 2 },
  shelf: { position: [-5.85, 2.3, -3.2] as Position },
  poster: { position: [3.4, 2.55, -4.36] as Position },
  forgeRacks: { positions: [[6.0, 0, -3.55], [6.0, 0, -2.35]] as Position[], rotationY: -Math.PI / 2 },
  opsBench: { position: [5.7, 0, 0.6] as Position, rotationY: -Math.PI / 2 },
  opsChair: { position: [4.55, 0, 0.6] as Position, rotationY: Math.PI / 2 },
  window: { position: [6.42, 2.5, 0.6] as Position, rotationY: -Math.PI / 2 },
  coffeeMachine: { position: [-4.5, 0, 3.8] as Position, rotationY: Math.PI * 0.7 },
  plant: { position: [-5.6, 0, 3.4] as Position },
  rug: { position: [-1.4, 0.012, -2.3] as Position },

  // Architectural layer (pass 2) — every light pool gets a visible SOURCE
  // or architectural context so illumination never reads as sourceless.
  pendant: { position: [-1.4, 0, -2.9] as Position },          // hero spot fixture over the desk
  downlights: { positions: [[3.0, 0.8], [-4.2, 2.9]] as [number, number][] },
  wallPanels: { x: -1.4, z: -4.37, count: 5, width: 0.52, gap: 0.16 } as const,
  floorDuct: { from: [-1.4, -3.35] as [number, number], to: [-1.4, -1.1] as [number, number], width: 0.22 },
  ventGrille: { position: [6.39, 3.55, 2.7] as Position },
  conduit: { y: 3.9, zFrom: -3.5, zTo: -2.15 },
  clock: { position: [-4.6, 2.95, -4.37] as Position },
} as const

/** Camera defaults — third-person view framed on the primary workstation. */
export const CAMERA_DEFAULTS = {
  position: [6.0, 4.2, 5.4] as Position,
  // Target sits between the worker (spawn −1.4, −2.3) and the monitor wall,
  // so the establishing shot anchors on Golem + workstation — "this is
  // where Golem works" — with the forge/ops zones reading as depth behind.
  target: [-1.15, 1.05, -2.35] as Position,
  minDistance: 3,
  maxDistance: 12.5,
  maxPolarAngle: Math.PI / 2.1,
  minPolarAngle: Math.PI / 6,
  /** Horizontal center of the room — focus offsets aim through this. */
  roomCenterZ: -1.0,
  /** Exponential glide rate (per second) toward a focus/reset pose. */
  glideRate: 3.2,
  /** Remaining distance below which a glide is considered arrived. */
  glideEpsilon: 0.02,
  /** Look-at breathing amplitude (world units) while at the home view. */
  swayAmplitude: 0.06,
  /** Look-at breathing speed. */
  swaySpeed: 0.3,
  /** Exponential tracking rate (per second) for follow mode. */
  followRate: 2.2,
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

// ── Character visual-state lights (pass 3) ─────────────────────────
// Keyed by VisualState (types.ts) — the interpreted side of the
// workspace pipeline. Restraint rules: one hue family per state, low
// amplitude modulation, no strobing. The back-core LED mirrors these
// dimmed; success/error get time-envelope treatment in character.tsx.

export type StateLightSpec = {
  /** Emissive color the visor + chest stripe settle on. */
  color: string
  /** Base emissive intensity of the visor. */
  intensity: number
}

export const STATE_LIGHTS: Record<VisualState, StateLightSpec> = {
  // Intensity CONTRAST is the at-a-glance carrier across the room: rest
  // states sit visibly dimmer than working states, so "who's busy" reads
  // without reading anything. Error keeps its amber pulse (character.tsx).
  idle: { color: VISOR_COLORS.idle, intensity: 0.55 },
  thinking: { color: VISOR_COLORS.thinking, intensity: 1.05 },
  planning: { color: VISOR_COLORS.thinking, intensity: 1.1 },
  coding: { color: VISOR_COLORS.typing, intensity: 1.1 },
  running: { color: VISOR_COLORS.inspecting, intensity: 1.2 },
  waiting: { color: VISOR_COLORS.waiting, intensity: 0.38 },
  success: { color: '#54e88a', intensity: 1.7 }, // flare decays via envelope
  error: { color: VISOR_COLORS.error, intensity: 1.0 },
  walking: { color: VISOR_COLORS.walking, intensity: 0.65 },
}

/**
 * The DOM-side sibling of STATE_LIGHTS: one restrained accent per visual
 * state for HUD dots / status chips. Same hues the scene already speaks
 * (Golem green, monitor blue, forge amber) — no new neon introduced.
 * Keyed by the shared WorkspacePhase/GolemVisualState vocabulary (plain
 * strings so constants.ts stays free of imports from its consumers).
 */
export const STATE_UI: Record<string, { dot: string; text: string }> = {
  idle: { dot: '#3a9e60', text: 'text-primary' },
  thinking: { dot: '#7fb0dd', text: 'text-[#9cc3e4]' },
  planning: { dot: '#c9a86a', text: 'text-[#d8bd8c]' },
  coding: { dot: '#4a9eff', text: 'text-[#82bcff]' },
  running: { dot: '#56b8d8', text: 'text-[#8fd2e8]' },
  waiting: { dot: '#8a93a0', text: 'text-muted-foreground' },
  success: { dot: '#54e88a', text: 'text-[#7df0aa]' },
  error: { dot: '#ff6a3d', text: 'text-warning' },
}

/** Maps room events to activities. */
export const EVENT_ACTIVITY_MAP: Record<string, { activity: Activity; station?: string }> = {
  'drive.editing': { activity: 'typing', station: 'desk' },
  'drive.planning': { activity: 'thinking', station: 'whiteboard' },
  'drive.testing': { activity: 'inspecting', station: 'monitor' },
  'drive.idle': { activity: 'idle', station: 'desk' },
  'chat.responding': { activity: 'typing', station: 'desk' },
  'chat.thinking': { activity: 'thinking', station: 'desk' },
  'cruise.scanning': { activity: 'inspecting', station: 'monitor' },
  'cruise.fixing': { activity: 'typing', station: 'desk' },
  'lab.evolving': { activity: 'thinking', station: 'whiteboard' },
  'memory.storing': { activity: 'celebrating', station: 'desk' },
  'system.idle': { activity: 'idle', station: 'desk' },
  // Approval gates and other "waiting on Henry" states — the worker stays
  // put at the desk and visibly waits rather than wandering.
  'system.waiting': { activity: 'waiting', station: 'desk' },
  'drive.error': { activity: 'error', station: 'desk' },
  'cruise.error': { activity: 'error', station: 'desk' },
  'system.error': { activity: 'error', station: 'desk' },
}

/**
 * Maps an opening surface ("See Golem" entry points) to the event dispatched
 * on arrival — working if the surface had an active run, idle otherwise.
 * Keys match the `from` query param on /room. The workspace keys mirror the
 * navigation layer's destinations (see navigation.ts): every surface the
 * Atelier links OUT to can hand context back IN via /atelier?from=<key>.
 */
export const SURFACE_ENTRY_EVENTS: Record<string, { working: RoomEventType; idle: RoomEventType }> = {
  drive: { working: 'drive.editing', idle: 'drive.idle' },
  cruise: { working: 'cruise.scanning', idle: 'system.idle' },
  learn: { working: 'lab.evolving', idle: 'system.idle' },
  chat: { working: 'chat.responding', idle: 'system.idle' },
  // Unified-workspace destinations (all /forge?tab=… routes):
  forge: { working: 'drive.editing', idle: 'drive.idle' },
  command: { working: 'drive.testing', idle: 'drive.idle' },
  missions: { working: 'cruise.scanning', idle: 'system.idle' },
  agency: { working: 'drive.planning', idle: 'system.idle' },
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
    position: [-1.4, 0, -3.45],
    rotationY: 0,
    activities: ['typing', 'waiting', 'celebrating', 'idle'],
    standPosition: [-1.4, 0, -2.35],
  },
  {
    id: 'monitor',
    label: 'Monitor',
    position: [-1.4, 2.0, -3.95],
    rotationY: 0,
    activities: ['inspecting', 'lookingAround'],
    standPosition: [-2.9, 0, -2.9],
  },
  {
    id: 'whiteboard',
    label: 'Whiteboard',
    position: [-6.3, 0, -0.6],
    rotationY: Math.PI / 2,
    activities: ['thinking', 'lookingAround'],
    standPosition: [-5.1, 0, -0.6],
  },
  {
    id: 'coffee',
    label: 'Coffee Machine',
    position: [-4.5, 0, 3.8],
    rotationY: Math.PI * 0.7,
    activities: ['waiting', 'lookingAround'],
    standPosition: [-3.6, 0, 3.1],
  },
  {
    id: 'window',
    label: 'Window',
    position: [6.4, 2, 0.6],
    rotationY: -Math.PI / 2,
    activities: ['thinking', 'lookingAround', 'idle'],
    standPosition: [4.6, 0, 2.2],
  },
  {
    id: 'forge',
    label: 'Forge Racks',
    position: [6.0, 0, -2.95],
    rotationY: -Math.PI / 2,
    activities: ['inspecting', 'lookingAround', 'typing'],
    standPosition: [4.8, 0, -2.95],
  },
  {
    id: 'ops',
    label: 'Agent Ops',
    position: [5.7, 0, 0.6],
    rotationY: -Math.PI / 2,
    activities: ['typing', 'lookingAround', 'waiting'],
    standPosition: [4.55, 0, 0.6],
  },
]

// ── The Office Room ────────────────────────────────────────────────

/** The office room — the first and currently only room. */
export const OFFICE_ROOM: RoomDefinition = {
  id: 'office',
  name: 'Golem HQ — Atelier',
  description: 'AI operations floor',
  cameraInitial: CAMERA_DEFAULTS.position,
  cameraTarget: CAMERA_DEFAULTS.target,
  focusTargets: [
    {
      id: 'main-desk',
      label: 'Main Desk',
      position: [-1.4, 1.35, -3.1],
      distance: 4.6,
    },
    {
      id: 'monitor',
      label: 'Monitor Array',
      position: [-1.4, 2.0, -3.9],
      distance: 3.2,
    },
    {
      id: 'whiteboard',
      label: 'Mission Board',
      position: [-5.9, 1.7, -0.6],
      distance: 3.8,
    },
    {
      id: 'forge',
      label: 'Forge Racks',
      position: [5.6, 1.4, -2.95],
      distance: 3.8,
    },
    {
      id: 'ops',
      label: 'Agent Ops',
      position: [5.3, 1.3, 0.6],
      distance: 3.4,
    },
  ],
  characterSpawn: [-1.4, 0, -2.3],
  // Base fill only — pass 2 pushes illumination into layered pools
  // (lighting.tsx), so the flat ambient floor sits lower than before.
  ambientIntensity: 0.5,
  accentColor: COLORS.primary,
  stations: STATIONS,
}

/** Room registry — today just the office. Future: Drive, Cruise, Chat, etc. */
export const ROOMS: RoomRegistry = {
  office: OFFICE_ROOM,
}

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
  // Character pass-3 timing
  typingBurstCycle: 0.13,     // coding types in slow bursts, not a machine gun
  runningBobSpeed: 2.4,       // standing "engaged" bob while monitoring runs
  statusBlinkHz: 1.2,         // back-core LED blink rate during error
  successFlashDecay: 0.9,     // exp decay constant of the success flare
  // Pose blending — exponential smoothing rates (per second). States BLEND:
  // a faster rate while a transition is fresh, a lazier one once settled.
  blendRateActive: 5.5,
  blendRateSettled: 3.0,
  // Legs grow/shrink in over ~180ms on sit↔stand instead of popping.
  legRampRate: 14,
  // Hover highlight fade for interactive object volumes.
  hoverFadeRate: 10,
  hoverOutlineOpacity: 0.32,
  hoverSheenOpacity: 0.05,
  // Hotspot discoverability — corner brackets breathe faintly even when
  // untouched (staggered per zone) so interactive objects read without
  // labels floating in the room.
  hotspotIdleOpacity: 0.055,
  hotspotShimmerSpeed: 0.7,
  // Focus flash — outline flares when its zone's glide starts, then decays.
  focusFlashOpacity: 0.5,
  focusFlashDecay: 1.8,
  // Environment atmosphere (pass 2)
  dustParticleCount: 48,
  dustSizeMin: 0.008,
  dustSizeMax: 0.028,
  shaftPeakOpacity: 0.05,
} as const
