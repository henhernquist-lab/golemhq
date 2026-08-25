import { useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { DoubleSide } from 'three'
import type { MeshStandardMaterial } from 'three'
import { COLORS, ROOM_DIMS, ANIM, LAYOUT } from './constants'
import type { Position } from './types'
import { ContactShadow } from './contact-shadow'

// ───────────────────────────────────────────────────────────────────
// Furniture — all geometry is built from R3F primitives (boxes, planes),
// laid out zone by zone per LAYOUT in constants.ts:
//
//   BACK   Desk + MonitorArray — the primary workstation / visual anchor
//   LEFT   Whiteboard (mission planning), Shelf
//   RIGHT  ForgeRacks, OpsBench (+ second chair), Window
//   FRONT  break corner (CoffeeMachine, Plant), Rug under the desk zone
//
// Pass 2 (visual quality):
//   - Materials come in FAMILIES (steelPainted / aluminum / walnut /
//     laminate / plasticMatte / ceramic / fabric) with distinct
//     roughness+metalness so surfaces read as different stuff, not one
//     gray blob. Metalness is safe here because scene.tsx carries a dim
//     static IBL for reflections.
//   - Architectural layer: acoustic wall panels, dado rails, ceiling
//     pendant + downlight discs (visible SOURCES for lighting.tsx pools),
//     floor tile seams, conduits, vent, clock.
//   - Small props: headset, power strip, sticky notes, UPS, books,
//     windowsill, coffee cup.
//
// No external GLTF assets; individual components can later be swapped
// for loaded models without touching the rest.
// ───────────────────────────────────────────────────────────────────

/** Floor — polished concrete: picks up specular pools from every light source. */
export function Floor() {
  return (
    <mesh
      rotation={[-Math.PI / 2, 0, 0]}
      position={[0, 0, 0]}
      receiveShadow
    >
      <planeGeometry args={[ROOM_DIMS.width, ROOM_DIMS.depth]} />
      <meshStandardMaterial
        color={COLORS.floor}
        roughness={0.32}
        metalness={0.07}
      />
    </mesh>
  )
}

/** Back wall — behind the primary workstation. */
export function WallBack() {
  return (
    <mesh position={[0, ROOM_DIMS.height / 2, -ROOM_DIMS.depth / 2]} receiveShadow>
      <boxGeometry args={[ROOM_DIMS.width, ROOM_DIMS.height, ROOM_DIMS.wallThickness]} />
      <meshStandardMaterial color={COLORS.wallBack} roughness={0.92} metalness={0} />
    </mesh>
  )
}

/** Left wall — behind the mission board. */
export function WallLeft() {
  return (
    <mesh
      position={[-ROOM_DIMS.width / 2, ROOM_DIMS.height / 2, 0]}
      rotation={[0, Math.PI / 2, 0]}
      receiveShadow
    >
      <boxGeometry args={[ROOM_DIMS.depth, ROOM_DIMS.height, ROOM_DIMS.wallThickness]} />
      <meshStandardMaterial color={COLORS.wallLeft} roughness={0.92} metalness={0} />
    </mesh>
  )
}

/** Right wall — carries the forge racks, ops bench and window. */
export function WallRight() {
  return (
    <mesh
      position={[ROOM_DIMS.width / 2, ROOM_DIMS.height / 2, 0]}
      rotation={[0, Math.PI / 2, 0]}
      receiveShadow
    >
      <boxGeometry args={[ROOM_DIMS.depth, ROOM_DIMS.height, ROOM_DIMS.wallThickness]} />
      <meshStandardMaterial color={COLORS.wallRight} roughness={0.92} metalness={0} />
    </mesh>
  )
}

/** Ceiling — dark plane above, absorbs light. */
export function Ceiling() {
  return (
    <mesh
      rotation={[Math.PI / 2, 0, 0]}
      position={[0, ROOM_DIMS.height, 0]}
    >
      <planeGeometry args={[ROOM_DIMS.width, ROOM_DIMS.depth]} />
      <meshStandardMaterial color={COLORS.ceiling} roughness={1} metalness={0} />
    </mesh>
  )
}

/** Baseboards — finished floor edges so walls meet the floor deliberately. */
function Baseboards() {
  const h = 0.12
  return (
    <group>
      <mesh position={[0, h / 2, -ROOM_DIMS.depth / 2 + 0.11]}>
        <boxGeometry args={[ROOM_DIMS.width - 0.2, h, 0.03]} />
        <meshStandardMaterial color={COLORS.baseboard} roughness={0.8} metalness={0.05} />
      </mesh>
      <mesh position={[-ROOM_DIMS.width / 2 + 0.11, h / 2, 0]}>
        <boxGeometry args={[0.03, h, ROOM_DIMS.depth - 0.2]} />
        <meshStandardMaterial color={COLORS.baseboard} roughness={0.8} metalness={0.05} />
      </mesh>
      <mesh position={[ROOM_DIMS.width / 2 - 0.11, h / 2, 0]}>
        <boxGeometry args={[0.03, h, ROOM_DIMS.depth - 0.2]} />
        <meshStandardMaterial color={COLORS.baseboard} roughness={0.8} metalness={0.05} />
      </mesh>
    </group>
  )
}

/**
 * WallArchitecture — dado rail lines on all three walls, an acoustic
 * panel grid behind the monitor array (gives the anchor wall texture),
 * a conduit run feeding the forge racks, and a vent grille.
 * Everything sits ≥0.02 proud of the wall face — no z-fighting.
 */
function WallArchitecture() {
  const d = ROOM_DIMS.depth
  const panelX = LAYOUT.wallPanels.x
  const panelSpan = LAYOUT.wallPanels.count * LAYOUT.wallPanels.width +
    (LAYOUT.wallPanels.count - 1) * LAYOUT.wallPanels.gap

  return (
    <group>
      {/* Dado rails — left/right full run, back wall split around panels */}
      <mesh position={[-ROOM_DIMS.width / 2 + 0.11, 1.05, 0]}>
        <boxGeometry args={[0.03, 0.05, d - 0.8]} />
        <meshStandardMaterial color="#333a3f" roughness={0.85} metalness={0.05} />
      </mesh>
      <mesh position={[ROOM_DIMS.width / 2 - 0.11, 1.05, 0]}>
        <boxGeometry args={[0.03, 0.05, d - 0.8]} />
        <meshStandardMaterial color="#333a3f" roughness={0.85} metalness={0.05} />
      </mesh>
      <mesh position={[-(panelSpan / 2 + 3.2) / 2 - 0.1, 1.05, -ROOM_DIMS.depth / 2 + 0.11]}>
        <boxGeometry args={[(ROOM_DIMS.width / 2) - panelSpan / 2 - 0.2, 0.05, 0.03]} />
        <meshStandardMaterial color="#333a3f" roughness={0.85} metalness={0.05} />
      </mesh>
      <mesh position={[(panelSpan / 2 + ROOM_DIMS.width / 2) / 2 + 0.05, 1.05, -ROOM_DIMS.depth / 2 + 0.11]}>
        <boxGeometry args={[(ROOM_DIMS.width / 2) - panelSpan / 2 - 0.1, 0.05, 0.03]} />
        <meshStandardMaterial color="#333a3f" roughness={0.85} metalness={0.05} />
      </mesh>

      {/* Acoustic panels behind the command array — fabric-faced, matte */}
      {Array.from({ length: LAYOUT.wallPanels.count }, (_, i) => {
        const x = panelX - panelSpan / 2 + LAYOUT.wallPanels.width / 2 +
          i * (LAYOUT.wallPanels.width + LAYOUT.wallPanels.gap)
        return (
          <mesh key={i} position={[x, 2.15, LAYOUT.wallPanels.z]} receiveShadow>
            <boxGeometry args={[LAYOUT.wallPanels.width, 3.2, 0.06]} />
            <meshStandardMaterial color={COLORS.panelFabric} roughness={0.96} metalness={0} />
          </mesh>
        )
      })}

      {/* Conduit run on the right wall, dropping into each forge rack */}
      <group>
        <mesh position={[ROOM_DIMS.width / 2 - 0.12, LAYOUT.conduit.y, (LAYOUT.conduit.zFrom + LAYOUT.conduit.zTo) / 2]}>
          <boxGeometry args={[0.05, 0.05, Math.abs(LAYOUT.conduit.zFrom - LAYOUT.conduit.zTo)]} />
          <meshStandardMaterial color={COLORS.aluDark} roughness={0.5} metalness={0.6} />
        </mesh>
        {LAYOUT.forgeRacks.positions.map((p, i) => (
          <mesh key={i} position={[ROOM_DIMS.width / 2 - 0.12, (LAYOUT.conduit.y + 2.6) / 2, p[2]]}>
            <boxGeometry args={[0.05, LAYOUT.conduit.y - 2.6, 0.05]} />
            <meshStandardMaterial color={COLORS.aluDark} roughness={0.5} metalness={0.6} />
          </mesh>
        ))}
        <mesh position={[ROOM_DIMS.width / 2 - 0.13, LAYOUT.conduit.y, LAYOUT.conduit.zFrom]}>
          <boxGeometry args={[0.14, 0.14, 0.14]} />
          <meshStandardMaterial color={COLORS.aluDark} roughness={0.5} metalness={0.6} />
        </mesh>
      </group>

      {/* Vent grille — high on the right wall */}
      <group position={LAYOUT.ventGrille.position}>
        <mesh>
          <boxGeometry args={[0.03, 0.42, 0.92]} />
          <meshStandardMaterial color={COLORS.aluDark} roughness={0.55} metalness={0.5} />
        </mesh>
        {[0, 1, 2, 3, 4].map((i) => (
          <mesh key={i} position={[-0.008, -0.14 + i * 0.07, 0]}>
            <boxGeometry args={[0.012, 0.03, 0.86]} />
            <meshStandardMaterial color={COLORS.seamDark} roughness={0.9} metalness={0} />
          </mesh>
        ))}
      </group>

      {/* Wall clock — quiet analog detail on the back wall */}
      <group position={LAYOUT.clock.position}>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.22, 0.22, 0.03, 24]} />
          <meshStandardMaterial color={COLORS.ceramic} roughness={0.6} metalness={0.05} />
        </mesh>
        <mesh position={[0, 0, 0.017]}>
          <circleGeometry args={[0.205, 24]} />
          <meshStandardMaterial color="#dfe4e8" roughness={0.7} metalness={0} />
        </mesh>
        {[0, 1, 2, 3].map((i) => {
          const a = (i * Math.PI) / 2
          return (
            <mesh key={i} position={[Math.sin(a) * 0.16, Math.cos(a) * 0.16, 0.02]}>
              <boxGeometry args={[0.015, 0.04, 0.004]} />
              <meshStandardMaterial color="#22282c" roughness={0.8} metalness={0} />
            </mesh>
          )
        })}
        <mesh position={[0, 0.045, 0.022]} rotation={[0, 0, 0.7]}>
          <boxGeometry args={[0.018, 0.11, 0.004]} />
          <meshStandardMaterial color="#22282c" roughness={0.8} metalness={0} />
        </mesh>
        <mesh position={[0, 0.03, 0.026]} rotation={[0, 0, -1.9]}>
          <boxGeometry args={[0.02, 0.07, 0.004]} />
          <meshStandardMaterial color="#8a4438" roughness={0.7} metalness={0} />
        </mesh>
      </group>
    </group>
  )
}

/**
 * CeilingFixtures — visible sources for the lighting rig's overhead pools:
 * the pendant over the main desk (hero spot lives just beneath its shade)
 * and two flush downlight discs (the circulation fill point sits below
 * them). Light without a visible source reads as a bug; this fixes that.
 */
function CeilingFixtures() {
  const H = ROOM_DIMS.height
  return (
    <group>
      {/* Pendant over the primary workstation */}
      <group position={LAYOUT.pendant.position}>
        <mesh position={[0, H - 0.015, 0]}>
          <cylinderGeometry args={[0.08, 0.08, 0.03, 12]} />
          <meshStandardMaterial color={COLORS.aluDark} roughness={0.5} metalness={0.6} />
        </mesh>
        <mesh position={[0, H - 0.44, 0]}>
          <cylinderGeometry args={[0.01, 0.01, 0.84, 8]} />
          <meshStandardMaterial color="#1d2226" roughness={0.6} metalness={0.3} />
        </mesh>
        <mesh position={[0, 3.72, 0]} castShadow>
          <coneGeometry args={[0.42, 0.28, 20, 1, true]} />
          <meshStandardMaterial
            color={COLORS.steelPainted}
            roughness={0.5}
            metalness={0.55}
            side={DoubleSide}
          />
        </mesh>
        {/* Bulb disc — the actual glow source, faces down into the pool */}
        <mesh position={[0, 3.66, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.3, 20]} />
          <meshStandardMaterial
            color="#ffdcae"
            emissive="#ffdcae"
            emissiveIntensity={2.0}
            roughness={0.4}
          />
        </mesh>
      </group>

      {/* Flush downlight discs */}
      {LAYOUT.downlights.positions.map(([x, z], i) => (
        <group key={i} position={[x, 0, z]}>
          <mesh position={[0, H - 0.015, 0]}>
            <cylinderGeometry args={[0.17, 0.17, 0.03, 16]} />
            <meshStandardMaterial color={COLORS.baseboard} roughness={0.6} metalness={0.3} />
          </mesh>
          <mesh position={[0, H - 0.026, 0]}>
            <cylinderGeometry args={[0.135, 0.135, 0.022, 16]} />
            <meshStandardMaterial
              color="#dfe9ef"
              emissive="#dfe9ef"
              emissiveIntensity={1.3}
              roughness={0.4}
            />
          </mesh>
        </group>
      ))}
    </group>
  )
}

/**
 * FloorDetails — large-format tile seams break up the concrete slab;
 * a floor socket sits by the ops bench so the bench's power has an origin.
 */
function FloorDetails() {
  const seamsX = [-2.9, -0.3, 2.3]
  const seamsZ = [-3.9, -1.3, 1.3, 3.9]
  return (
    <group>
      {seamsX.map((z) => (
        <mesh key={`x${z}`} position={[0, 0.005, z]}>
          <boxGeometry args={[ROOM_DIMS.width - 0.4, 0.008, 0.025]} />
          <meshStandardMaterial color={COLORS.seamDark} roughness={0.9} metalness={0} />
        </mesh>
      ))}
      {seamsZ.map((x) => (
        <mesh key={`z${x}`} position={[x, 0.005, 0]}>
          <boxGeometry args={[0.025, 0.008, ROOM_DIMS.depth - 0.4]} />
          <meshStandardMaterial color={COLORS.seamDark} roughness={0.9} metalness={0} />
        </mesh>
      ))}

      {/* Floor socket by the ops bench */}
      <group position={[4.35, 0, 1.15]}>
        <mesh position={[0, 0.03, 0]}>
          <boxGeometry args={[0.26, 0.05, 0.2]} />
          <meshStandardMaterial color={COLORS.aluDark} roughness={0.45} metalness={0.7} />
        </mesh>
        <mesh position={[0, 0.058, 0]}>
          <boxGeometry args={[0.2, 0.012, 0.14]} />
          <meshStandardMaterial color="#22262a" roughness={0.7} metalness={0.1} />
        </mesh>
      </group>
    </group>
  )
}

/** Desk — the primary workstation, sized and lit to anchor the room. */
export function Desk() {
  return (
    <group position={LAYOUT.desk.position}>
      {/* Walnut laminate top — warm counterpoint to all the graphite */}
      <mesh position={[0, 1.0, 0]} castShadow receiveShadow>
        <boxGeometry args={[4.4, 0.08, 2.0]} />
        <meshStandardMaterial color={COLORS.walnut} roughness={0.42} metalness={0.04} />
      </mesh>
      {/* Painted steel legs */}
      {[
        [-2.05, 0.5, -0.9],
        [2.05, 0.5, -0.9],
        [-2.05, 0.5, 0.9],
        [2.05, 0.5, 0.9],
      ].map((pos, i) => (
        <mesh key={i} position={pos as Position} castShadow>
          <boxGeometry args={[0.08, 1.0, 0.08]} />
          <meshStandardMaterial color={COLORS.steelPainted} roughness={0.5} metalness={0.65} />
        </mesh>
      ))}
      {/* Rear cable spine — hides the monitor cabling, grounds the array */}
      <mesh position={[0, 0.78, -0.82]} castShadow>
        <boxGeometry args={[4.2, 0.1, 0.06]} />
        <meshStandardMaterial color={COLORS.aluDark} roughness={0.45} metalness={0.7} />
      </mesh>
      {/* Accent strip — thin green line along the front edge */}
      <mesh position={[0, 1.04, 0.99]}>
        <boxGeometry args={[4.3, 0.01, 0.02]} />
        <meshStandardMaterial
          color={COLORS.primary}
          emissive={COLORS.primary}
          emissiveIntensity={0.8}
          roughness={0.3}
        />
      </mesh>
      {/* Under-desk LED strip — visible source of the green floor wash
          (its light lives in lighting.tsx as the under-desk point light) */}
      <mesh position={[0, 0.94, 0.96]}>
        <boxGeometry args={[4.2, 0.025, 0.03]} />
        <meshStandardMaterial
          color={COLORS.primary}
          emissive={COLORS.primary}
          emissiveIntensity={2.2}
          roughness={0.3}
        />
      </mesh>
      {/* Keyboard — matte plastic, deliberately NOT metallic */}
      <mesh position={[0, 1.05, 0.55]} castShadow>
        <boxGeometry args={[1.2, 0.03, 0.35]} />
        <meshStandardMaterial color={COLORS.plasticMatte} roughness={0.8} metalness={0} />
      </mesh>
      {/* Machine tower under the desk, right side — brushed aluminum */}
      <group position={[1.55, 0, -0.55]}>
        <mesh position={[0, 0.45, 0]} castShadow>
          <boxGeometry args={[0.34, 0.88, 0.62]} />
          <meshStandardMaterial color={COLORS.aluminum} roughness={0.35} metalness={0.85} />
        </mesh>
        {/* Dark front fascia */}
        <mesh position={[0, 0.45, 0.315]}>
          <boxGeometry args={[0.3, 0.84, 0.015]} />
          <meshStandardMaterial color="#22262a" roughness={0.6} metalness={0.1} />
        </mesh>
        <mesh position={[0, 0.78, 0.325]}>
          <sphereGeometry args={[0.018, 8, 8]} />
          <meshStandardMaterial
            color={COLORS.primaryGlow}
            emissive={COLORS.primaryGlow}
            emissiveIntensity={0.9}
          />
        </mesh>
        {/* Floor outlet the tower plugs into — completes the power story
            (the strip under the desk feeds it, this grounds it) */}
        <group position={[1.55, 0, -0.98]}>
          <mesh position={[0, 0.006, 0]}>
            <boxGeometry args={[0.2, 0.012, 0.14]} />
            <meshStandardMaterial color={COLORS.aluDark} roughness={0.45} metalness={0.7} />
          </mesh>
          <mesh position={[0, 0.013, 0]}>
            <boxGeometry args={[0.13, 0.006, 0.08]} />
            <meshStandardMaterial color="#22262a" roughness={0.7} metalness={0.1} />
          </mesh>
        </group>
      </group>
      {/* Mug — ceramic, a small bright human accent */}
      <group position={[-0.55, 1.04, 0.35]}>
        <mesh position={[0, 0.11, 0]} castShadow>
          <cylinderGeometry args={[0.07, 0.06, 0.22, 12]} />
          <meshStandardMaterial color={COLORS.ceramic} roughness={0.75} metalness={0} />
        </mesh>
        <mesh position={[0, 0.215, 0]}>
          <cylinderGeometry args={[0.055, 0.055, 0.01, 12]} />
          <meshStandardMaterial color="#241a12" roughness={0.35} metalness={0} />
        </mesh>
      </group>
      {/* Headset resting on the desk — quiet "operator was here" prop */}
      <group position={[0.85, 1.08, 0.35]} rotation={[Math.PI / 2.3, 0, 0.3]}>
        <mesh>
          <torusGeometry args={[0.105, 0.014, 8, 20]} />
          <meshStandardMaterial color="#23282c" roughness={0.55} metalness={0.15} />
        </mesh>
        {([-1, 1] as const).map((s) => (
          <mesh key={s} position={[s * 0.108, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.045, 0.045, 0.03, 12]} />
            <meshStandardMaterial color="#2b3135" roughness={0.6} metalness={0.1} />
          </mesh>
        ))}
      </group>
      {/* Power strip under the desk lip, standby LED */}
      <group position={[-0.2, 0.14, -2.7]}>
        <mesh>
          <boxGeometry args={[0.55, 0.045, 0.13]} />
          <meshStandardMaterial color={COLORS.plasticMatte} roughness={0.75} metalness={0} />
        </mesh>
        <mesh position={[0.2, 0.0, -0.068]}>
          <sphereGeometry args={[0.008, 6, 6]} />
          <meshStandardMaterial color="#ff5a4d" emissive="#ff5a4d" emissiveIntensity={0.9} />
        </mesh>
      </group>
    </group>
  )
}

/** Pulsing emissive screen with flicker — shared by every display. */
function PulsingScreen({
  position,
  width,
  height,
  children,
}: {
  position: Position
  width: number
  height: number
  children?: React.ReactNode
}) {
  const matRef = useRef<MeshStandardMaterial>(null)
  const flickerRef = useRef<{ active: boolean; elapsed: number }>({ active: false, elapsed: 0 })

  useFrame((state, delta) => {
    if (!matRef.current) return
    const t = state.clock.elapsedTime

    if (flickerRef.current.active) {
      flickerRef.current.elapsed += delta
      if (flickerRef.current.elapsed >= ANIM.monitorFlickerDuration) {
        flickerRef.current.active = false
        flickerRef.current.elapsed = 0
      }
      matRef.current.emissiveIntensity = 0.3
    } else {
      if (Math.random() < ANIM.monitorFlickerChance) {
        flickerRef.current.active = true
      }
      // Kept below bloom-out so screen content stays readable
      matRef.current.emissiveIntensity =
        0.55 + Math.sin(t * ANIM.monitorPulseSpeed) * ANIM.monitorPulseAmplitude
    }
  })

  return (
    <group position={position}>
      <mesh>
        <planeGeometry args={[width, height]} />
        <meshStandardMaterial
          ref={matRef}
          color={COLORS.monitorScreen}
          emissive={COLORS.monitorGlow}
          emissiveIntensity={0.55}
          roughness={0.2}
          metalness={0.1}
        />
      </mesh>
      {children}
    </group>
  )
}

/** Code-line strokes for an editor-style display, in local screen space. */
function ScreenLines({ scale = 1 }: { scale?: number }) {
  const lines = [
    { y: 0.42, w: 0.9, x: -0.45, c: COLORS.primary, e: 1.2 },
    { y: 0.3, w: 1.5, x: -0.15, c: '#8b99a5', e: 0.62 },
    { y: 0.18, w: 1.2, x: -0.3, c: '#8b99a5', e: 0.62 },
    { y: 0.06, w: 1.65, x: -0.08, c: COLORS.primaryDim, e: 0.9 },
    { y: -0.06, w: 1.0, x: -0.4, c: '#8b99a5', e: 0.62 },
    { y: -0.18, w: 1.35, x: -0.23, c: '#8b99a5', e: 0.62 },
    { y: -0.3, w: 0.7, x: -0.55, c: COLORS.primary, e: 1.2 },
    { y: -0.42, w: 1.5, x: -0.15, c: '#8b99a5', e: 0.62 },
  ]
  return (
    <group>
      {lines.map((line, i) => (
        <mesh key={i} position={[line.x * scale, line.y * scale, 0.005]}>
          <planeGeometry args={[line.w * scale, 0.045 * scale]} />
          <meshStandardMaterial
            color={line.c}
            emissive={line.c}
            emissiveIntensity={line.e}
            roughness={0.3}
          />
        </mesh>
      ))}
    </group>
  )
}

/**
 * Caret — a small editor cursor that blinks with a soft on/off ease
 * (~1 Hz, 60% duty). One mesh; the "someone is in this file" tell that
 * makes the command array read as LIVE rather than a screensaver.
 */
function Caret({ position, scale = 1 }: { position: Position; scale?: number }) {
  const matRef = useRef<MeshStandardMaterial>(null)
  useFrame((state) => {
    if (!matRef.current) return
    const t = state.clock.elapsedTime
    const phase = t % 1
    // Ease out of the OFF→ON edge so the blink never pops hard
    const on = phase < 0.6 ? 1 : Math.max(0, 1 - (phase - 0.6) * 8)
    matRef.current.emissiveIntensity = 0.25 + on * 1.05
  })
  return (
    <mesh position={position}>
      <planeGeometry args={[0.05 * scale, 0.05 * scale]} />
      <meshStandardMaterial
        ref={matRef}
        color={COLORS.primaryGlow}
        emissive={COLORS.primaryGlow}
        emissiveIntensity={0.8}
        roughness={0.3}
      />
    </mesh>
  )
}

/**
 * ScreenLog — a live agent-output feed: dense left-aligned rows, mostly
 * quiet gray, with occasional green status lines and one amber warning.
 * Gives the side monitor a DIFFERENT job than the editor wall — you can
 * read "logs over there" from across the room without parsing anything.
 */
function ScreenLog({ scale = 1 }: { scale?: number }) {
  const rows: Array<{ w: number; c: string; e: number }> = [
    { w: 0.62, c: '#8b99a5', e: 0.5 },
    { w: 0.94, c: COLORS.primaryDim, e: 0.75 },
    { w: 0.48, c: '#8b99a5', e: 0.5 },
    { w: 0.81, c: '#8b99a5', e: 0.5 },
    { w: 0.7, c: COLORS.noteAmber, e: 0.65 },
    { w: 0.55, c: '#8b99a5', e: 0.5 },
    { w: 0.88, c: COLORS.primaryDim, e: 0.75 },
    { w: 0.4, c: '#8b99a5', e: 0.5 },
    { w: 0.74, c: COLORS.primary, e: 0.9 },
    { w: 0.33, c: '#8b99a5', e: 0.5 },
  ]
  return (
    <group>
      {rows.map((r, i) => {
        const y = 0.31 - i * 0.069 * scale
        const w = r.w * scale
        return (
          <mesh key={i} position={[-0.52 * scale + w / 2, y, 0.005]}>
            <planeGeometry args={[w, 0.032 * scale]} />
            <meshStandardMaterial color={r.c} emissive={r.c} emissiveIntensity={r.e} roughness={0.3} />
          </mesh>
        )
      })}
      {/* Blink block cursor at the foot of the feed */}
      <mesh position={[-0.52 * scale + 0.02, 0.31 - rows.length * 0.069 * scale, 0.005]}>
        <planeGeometry args={[0.05 * scale, 0.04 * scale]} />
        <meshStandardMaterial color={COLORS.primaryGlow} emissive={COLORS.primaryGlow} emissiveIntensity={0.8} roughness={0.3} />
      </mesh>
    </group>
  )
}

/**
 * ScreenChart — a throughput column chart: deterministic bar heights,
 * faint gridlines, the leading bar lit brighter ("right now"). Reads as
 * mission telemetry instead of another wall of text.
 */
function ScreenChart({ scale = 1 }: { scale?: number }) {
  const heights = [0.16, 0.24, 0.19, 0.32, 0.27, 0.38, 0.3, 0.44, 0.36, 0.52, 0.47]
  return (
    <group>
      {/* Gridlines */}
      {[0.18, -0.02].map((y) => (
        <mesh key={`g${y}`} position={[0, y * scale, 0.004]}>
          <planeGeometry args={[1.08 * scale, 0.008 * scale]} />
          <meshStandardMaterial color="#5a646c" emissive="#5a646c" emissiveIntensity={0.25} roughness={0.4} />
        </mesh>
      ))}
      {/* Baseline */}
      <mesh position={[0, -0.28 * scale, 0.004]}>
        <planeGeometry args={[1.08 * scale, 0.01 * scale]} />
        <meshStandardMaterial color="#6a747c" emissive="#6a747c" emissiveIntensity={0.35} roughness={0.4} />
      </mesh>
      {heights.map((h, i) => (
        <mesh key={i} position={[-0.46 * scale + i * 0.092 * scale, -0.27 * scale + (h / 2) * scale, 0.005]}>
          <planeGeometry args={[0.055 * scale, h * scale]} />
          <meshStandardMaterial
            color={i === heights.length - 1 ? COLORS.primary : COLORS.primaryDim}
            emissive={i === heights.length - 1 ? COLORS.primary : COLORS.primaryDim}
            emissiveIntensity={i === heights.length - 1 ? 1.0 : 0.65}
            roughness={0.35}
          />
        </mesh>
      ))}
    </group>
  )
}

function MonitorBody({ width, height }: { width: number; height: number }) {
  return (
    <group>
      <mesh position={[0, 1.08, 0]} castShadow>
        <boxGeometry args={[width * 0.04, 0.3, 0.08]} />
        <meshStandardMaterial color={COLORS.aluDark} roughness={0.42} metalness={0.75} />
      </mesh>
      <mesh position={[0, 0.95, 0]} castShadow>
        <cylinderGeometry args={[0.25, 0.3, 0.04, 16]} />
        <meshStandardMaterial color={COLORS.aluDark} roughness={0.42} metalness={0.75} />
      </mesh>
      <mesh position={[0, 1.08 + 0.15 + height / 2, 0]} castShadow>
        <boxGeometry args={[width, height, 0.08]} />
        <meshStandardMaterial color={COLORS.aluDark} roughness={0.42} metalness={0.75} />
      </mesh>
    </group>
  )
}

/** Triple-monitor command array — the visual anchor of the room. */
export function MonitorArray() {
  const cy = 1.08 + 0.15 + 0.675
  return (
    <group position={LAYOUT.monitorArray.position}>
      <MonitorBody width={2.3} height={1.35} />
      <PulsingScreen position={[0, cy, 0.045]} width={2.15} height={1.2}>
        <ScreenLines />
        {/* Active-line caret — the center screen is the file being edited */}
        <Caret position={[0.42, 0.06, 0.006]} scale={0.9} />
      </PulsingScreen>
      <mesh position={[0.95, cy - 0.57, 0.05]}>
        <sphereGeometry args={[0.02, 8, 8]} />
        <meshStandardMaterial
          color={COLORS.primaryGlow}
          emissive={COLORS.primaryGlow}
          emissiveIntensity={1.0}
        />
      </mesh>
      {([-1, 1] as const).map((side) => (
        <group key={side} position={[side * 1.68, 0, 0.28]} rotation={[0, side * 0.45, 0]}>
          <mesh position={[0, 1.08, 0]} castShadow>
            <boxGeometry args={[0.06, 0.26, 0.06]} />
            <meshStandardMaterial color={COLORS.aluDark} roughness={0.42} metalness={0.75} />
          </mesh>
          <mesh position={[0, 0.95, 0]} castShadow>
            <cylinderGeometry args={[0.18, 0.22, 0.04, 12]} />
            <meshStandardMaterial color={COLORS.aluDark} roughness={0.42} metalness={0.75} />
          </mesh>
          <mesh position={[0, 1.83, 0]} castShadow>
            <boxGeometry args={[1.4, 0.95, 0.06]} />
            <meshStandardMaterial color={COLORS.aluDark} roughness={0.42} metalness={0.75} />
          </mesh>
          {/* Side monitors have distinct jobs: agent log feed left,
              throughput chart right — the wall reads as a working array,
              not one wallpaper stamped three times */}
          <PulsingScreen position={[0, 1.83, 0.035]} width={1.28} height={0.84}>
            {side === -1 ? <ScreenLog scale={0.62} /> : <ScreenChart scale={0.62} />}
          </PulsingScreen>
        </group>
      ))}
    </group>
  )
}

/** Office chair — parameterized so the ops bench gets its own. */
export function Chair({ position, rotationY = 0, onRug = false }: { position: Position; rotationY?: number; onRug?: boolean }) {
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {/* Contact shadow — above the rug crest when the chair sits on it,
          flush with the floor otherwise */}
      <ContactShadow scale={1.2} y={onRug ? 0.026 : 0.0065} opacity={0.32} />
      {/* Seat — upholstery fabric */}
      <mesh position={[0, 0.65, 0]} castShadow>
        <boxGeometry args={[0.8, 0.1, 0.8]} />
        <meshStandardMaterial color={COLORS.chairSeat} roughness={0.95} metalness={0} />
      </mesh>
      {/* Backrest — kept below head height; the old 1.0-tall slab reached
          y=1.65 and clipped straight through the seated character's head */}
      <mesh position={[0, 0.95, -0.44]} castShadow>
        <boxGeometry args={[0.76, 0.6, 0.07]} />
        <meshStandardMaterial color={COLORS.chair} roughness={0.95} metalness={0} />
      </mesh>
      {/* Center column — brushed steel */}
      <mesh position={[0, 0.35, 0]} castShadow>
        <cylinderGeometry args={[0.06, 0.06, 0.5, 12]} />
        <meshStandardMaterial color={COLORS.aluDark} roughness={0.45} metalness={0.7} />
      </mesh>
      {/* Base — 5-point star (simplified as a flat disc) */}
      <mesh position={[0, 0.08, 0]} castShadow>
        <cylinderGeometry args={[0.4, 0.45, 0.06, 5]} />
        <meshStandardMaterial color={COLORS.aluDark} roughness={0.45} metalness={0.7} />
      </mesh>
    </group>
  )
}

/** Keyboard LED — small green LED on the desk that pulses. */
export function KeyboardLed() {
  const matRef = useRef<MeshStandardMaterial>(null)

  useFrame((state) => {
    if (!matRef.current) return
    const t = state.clock.elapsedTime
    matRef.current.emissiveIntensity =
      1.2 + Math.sin(t * ANIM.keyboardLedPulseSpeed) * ANIM.keyboardLedPulseAmplitude
  })

  return (
    <group position={LAYOUT.desk.position}>
      <mesh position={[-0.75, 1.075, 0.55]}>
        <sphereGeometry args={[0.015, 8, 8]} />
        <meshStandardMaterial
          ref={matRef}
          color={COLORS.keyboardLed}
          emissive={COLORS.keyboardLed}
          emissiveIntensity={0.3}
          roughness={0.2}
        />
      </mesh>
    </group>
  )
}

/** Desk lamp — warm task light on the anchor desk's left end. */
export function DeskLamp() {
  const matRef = useRef<MeshStandardMaterial>(null)
  const lightRef = useRef<import('three').PointLight>(null)

  useFrame((state) => {
    const t = state.clock.elapsedTime
    const glow = 1.1 + Math.sin(t * ANIM.lampGlowSpeed) * ANIM.lampGlowAmplitude * 4
    if (matRef.current) {
      matRef.current.emissiveIntensity = glow
    }
    // Physical units — the lamp is a real local light source now
    if (lightRef.current) {
      lightRef.current.intensity = glow * 6
    }
  })

  return (
    <group position={[-2.95, 1.04, -3.3]} rotation={[0, 0.5, 0]}>
      <mesh position={[0, 0.02, 0]} castShadow>
        <cylinderGeometry args={[0.12, 0.14, 0.04, 12]} />
        <meshStandardMaterial color={COLORS.aluDark} roughness={0.45} metalness={0.7} />
      </mesh>
      <mesh position={[0, 0.25, 0.05]} rotation={[0.3, 0, 0]} castShadow>
        <cylinderGeometry args={[0.02, 0.02, 0.5, 8]} />
        <meshStandardMaterial color={COLORS.aluDark} roughness={0.45} metalness={0.7} />
      </mesh>
      <mesh position={[0, 0.45, 0.15]} rotation={[Math.PI * 0.7, 0, 0]} castShadow>
        <coneGeometry args={[0.12, 0.15, 12]} />
        <meshStandardMaterial color={COLORS.deskLampHead} roughness={0.5} metalness={0.5} />
      </mesh>
      <mesh position={[0, 0.42, 0.18]}>
        <sphereGeometry args={[0.05, 8, 8]} />
        <meshStandardMaterial
          ref={matRef}
          color={COLORS.lampLightColor}
          emissive={COLORS.lampLightColor}
          emissiveIntensity={1.1}
          roughness={0.1}
        />
      </mesh>
      <pointLight
        ref={lightRef}
        position={[0, 0.42, 0.18]}
        intensity={6}
        distance={3.5}
        color={COLORS.lampLightColor}
      />
    </group>
  )
}

/** Mission board — kanban columns, sticky notes and a marker. */
export function Whiteboard() {
  const columns = [-1.05, 0, 1.05]
  const items: Array<[number, number, number]> = [
    [-1.05, 2.32, 0.55], [-1.05, 2.14, 0.42], [-1.05, 1.96, 0.58], [-1.05, 1.78, 0.38],
    [0, 2.32, 0.5], [0, 2.14, 0.6], [0, 1.96, 0.44],
    [1.05, 2.32, 0.46], [1.05, 2.14, 0.55],
  ]
  const notes: Array<[number, number, string]> = [
    [-1.28, 2.46, COLORS.noteAmber],
    [-0.84, 2.5, COLORS.noteBlue],
    [0.2, 1.88, COLORS.noteGreen],
    [0.64, 2.44, COLORS.noteRose],
    [1.24, 1.94, COLORS.noteBlue],
  ]
  return (
    <group position={LAYOUT.whiteboard.position} rotation={[0, LAYOUT.whiteboard.rotationY, 0]}>
      <mesh position={[0, 2.0, 0]} castShadow>
        <boxGeometry args={[3.4, 1.9, 0.06]} />
        <meshStandardMaterial color={COLORS.steelPainted} roughness={0.55} metalness={0.5} />
      </mesh>
      {/* Surface — slightly lighter, matte */}
      <mesh position={[0, 2.0, 0.04]}>
        <planeGeometry args={[3.2, 1.7]} />
        <meshStandardMaterial color={COLORS.whiteboardSurface} roughness={0.9} metalness={0} />
      </mesh>
      {columns.map((x) => (
        <mesh key={`h${x}`} position={[x, 2.62, 0.05]}>
          <boxGeometry args={[0.72, 0.045, 0.002]} />
          <meshStandardMaterial color={COLORS.primary} emissive={COLORS.primary} emissiveIntensity={0.7} roughness={0.4} />
        </mesh>
      ))}
      {[-0.52, 0.52].map((x) => (
        <mesh key={`s${x}`} position={[x, 2.05, 0.05]}>
          <boxGeometry args={[0.015, 1.1, 0.002]} />
          <meshStandardMaterial color="#5a646c" emissive="#5a646c" emissiveIntensity={0.15} roughness={0.4} />
        </mesh>
      ))}
      {items.map(([x, y, w], i) => (
        <mesh key={`i${i}`} position={[x, y, 0.05]}>
          <boxGeometry args={[w, 0.1, 0.002]} />
          <meshStandardMaterial color="#5a646c" emissive="#5a646c" emissiveIntensity={0.18} roughness={0.4} />
        </mesh>
      ))}
      {/* Sticky notes — matte paper, non-emissive so they read as PAPER */}
      {notes.map(([x, y, c], i) => (
        <mesh key={`n${i}`} position={[x, y, 0.052]} rotation={[0, 0, (i % 3 - 1) * 0.06]}>
          <planeGeometry args={[0.1, 0.1]} />
          <meshStandardMaterial color={c} roughness={0.85} metalness={0} />
        </mesh>
      ))}
      <mesh position={[-1.05, 2.62, 0.055]}>
        <boxGeometry args={[0.09, 0.09, 0.002]} />
        <meshStandardMaterial color={COLORS.primary} emissive={COLORS.primary} emissiveIntensity={0.9} roughness={0.4} />
      </mesh>
      {/* Marker tray + marker */}
      <mesh position={[0, 1.02, 0.08]} castShadow>
        <boxGeometry args={[3.3, 0.06, 0.08]} />
        <meshStandardMaterial color={COLORS.aluDark} roughness={0.45} metalness={0.7} />
      </mesh>
      <mesh position={[-0.9, 1.07, 0.08]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.012, 0.012, 0.12, 8]} />
        <meshStandardMaterial color={COLORS.noteRose} roughness={0.6} metalness={0} />
      </mesh>
    </group>
  )
}

/** One forge server rack — unit rows, activity strips, status LEDs. */
function ForgeRack({
  position,
  rotationY,
  phase,
  withTerminal,
}: {
  position: Position
  rotationY: number
  phase: number
  withTerminal?: boolean
}) {
  const stripRef = useRef<MeshStandardMaterial>(null)

  useFrame((state) => {
    if (!stripRef.current) return
    const t = state.clock.elapsedTime
    stripRef.current.emissiveIntensity =
      0.8 + Math.sin(t * 1.6 + phase) * 0.45
  })

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {/* Contact shadow — grounds the tall mass against the wall */}
      <ContactShadow scale={1.35} opacity={0.3} />
      <mesh position={[0, 1.15, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.05, 2.3, 0.72]} />
        <meshStandardMaterial color={COLORS.steelPainted} roughness={0.5} metalness={0.6} />
      </mesh>
      {/* Alternating unit tones — subtle variation breaks the stamp effect */}
      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
        <mesh key={i} position={[0, 0.38 + i * 0.27, 0.37]} castShadow>
          <boxGeometry args={[0.92, 0.18, 0.03]} />
          <meshStandardMaterial
            color={i % 2 ? '#343b40' : COLORS.forgeRackUnit}
            roughness={0.5}
            metalness={0.55}
          />
        </mesh>
      ))}
      {/* Vertical activity strips — one pulses per rack */}
      <mesh position={[-0.44, 1.2, 0.38]}>
        <boxGeometry args={[0.05, 1.85, 0.02]} />
        <meshStandardMaterial
          ref={stripRef}
          color={COLORS.primary}
          emissive={COLORS.primary}
          emissiveIntensity={0.8}
          roughness={0.3}
        />
      </mesh>
      <mesh position={[0.44, 1.2, 0.38]}>
        <boxGeometry args={[0.05, 1.85, 0.02]} />
        <meshStandardMaterial
          color={COLORS.primaryDim}
          emissive={COLORS.primaryDim}
          emissiveIntensity={0.5}
          roughness={0.3}
        />
      </mesh>
      {/* Status LEDs — green ready, amber busy */}
      <mesh position={[0.3, 2.14, 0.38]}>
        <sphereGeometry args={[0.022, 8, 8]} />
        <meshStandardMaterial color={COLORS.primaryGlow} emissive={COLORS.primaryGlow} emissiveIntensity={1.1} />
      </mesh>
      <mesh position={[0.38, 2.14, 0.38]}>
        <sphereGeometry args={[0.022, 8, 8]} />
        <meshStandardMaterial color={COLORS.forgeLedAmber} emissive={COLORS.forgeLedAmber} emissiveIntensity={0.8} />
      </mesh>
      {/* Service terminal at eye height on the second rack */}
      {withTerminal && (
        <group>
          <mesh position={[-0.12, 1.52, 0.385]}>
            <planeGeometry args={[0.62, 0.4]} />
            <meshStandardMaterial
              color={COLORS.monitorScreen}
              emissive={COLORS.monitorGlow}
              emissiveIntensity={0.6}
              roughness={0.2}
            />
          </mesh>
          {[
            { y: 1.62, w: 0.42 },
            { y: 1.54, w: 0.3 },
            { y: 1.46, w: 0.48 },
            { y: 1.38, w: 0.24 },
          ].map((l, i) => (
            <mesh key={i} position={[-0.12, l.y, 0.39]}>
              <planeGeometry args={[l.w, 0.03]} />
              <meshStandardMaterial color={COLORS.primary} emissive={COLORS.primary} emissiveIntensity={0.8} roughness={0.3} />
            </mesh>
          ))}
          <mesh position={[-0.12, 1.22, 0.44]} castShadow>
            <boxGeometry args={[0.5, 0.04, 0.16]} />
            <meshStandardMaterial color={COLORS.plasticMatte} roughness={0.75} metalness={0} />
          </mesh>
        </group>
      )}
    </group>
  )
}

/** Forge zone — build infrastructure against the right wall's back corner. */
export function ForgeRacks() {
  const [a, b] = LAYOUT.forgeRacks.positions
  return (
    <group>
      <ForgeRack position={a} rotationY={LAYOUT.forgeRacks.rotationY} phase={0} />
      <ForgeRack position={b} rotationY={LAYOUT.forgeRacks.rotationY} phase={1.7} withTerminal />
      {/* UPS unit beside the second rack — the forge has a power story */}
      <group position={[5.15, 0, -1.55]}>
        <ContactShadow scale={0.85} opacity={0.3} />
        <mesh position={[0, 0.34, 0]} castShadow>
          <boxGeometry args={[0.48, 0.68, 0.55]} />
          <meshStandardMaterial color="#23282c" roughness={0.7} metalness={0.15} />
        </mesh>
        <mesh position={[-0.245, 0.55, 0]}>
          <sphereGeometry args={[0.02, 8, 8]} />
          <meshStandardMaterial color={COLORS.forgeLedAmber} emissive={COLORS.forgeLedAmber} emissiveIntensity={0.9} />
        </mesh>
      </group>
    </group>
  )
}

/** Secondary agent ops bench — dual displays under the window.
 *  Cooler laminate top distinguishes this station from the walnut anchor desk. */
export function OpsBench() {
  return (
    <group position={LAYOUT.opsBench.position} rotation={[0, LAYOUT.opsBench.rotationY, 0]}>
      <mesh position={[0, 1.0, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.4, 0.06, 0.9]} />
        <meshStandardMaterial color={COLORS.laminate} roughness={0.5} metalness={0.06} />
      </mesh>
      {[-1.14, 1.14].map((x) => (
        <mesh key={x} position={[x, 0.5, 0]} castShadow>
          <boxGeometry args={[0.06, 1.0, 0.8]} />
          <meshStandardMaterial color={COLORS.steelPainted} roughness={0.5} metalness={0.65} />
        </mesh>
      ))}
      <mesh position={[0, 0.72, -0.36]} castShadow>
        <boxGeometry args={[2.2, 0.5, 0.04]} />
        <meshStandardMaterial color={COLORS.steelPainted} roughness={0.5} metalness={0.65} />
      </mesh>
      {/* Accent strip along the front edge */}
      <mesh position={[0, 1.03, 0.44]}>
        <boxGeometry args={[2.3, 0.01, 0.02]} />
        <meshStandardMaterial
          color={COLORS.primaryDim}
          emissive={COLORS.primaryDim}
          emissiveIntensity={0.8}
          roughness={0.3}
        />
      </mesh>
      {/* Dual displays */}
      {([-1, 1] as const).map((side) => (
        <group key={side}>
          <mesh position={[side * 0.52, 1.16, -0.18]} castShadow>
            <boxGeometry args={[0.05, 0.22, 0.05]} />
            <meshStandardMaterial color={COLORS.aluDark} roughness={0.42} metalness={0.75} />
          </mesh>
          <mesh position={[side * 0.52, 1.48, -0.18]} castShadow>
            <boxGeometry args={[0.98, 0.62, 0.05]} />
            <meshStandardMaterial color={COLORS.aluDark} roughness={0.42} metalness={0.75} />
          </mesh>
          <PulsingScreen position={[side * 0.52, 1.48, -0.152]} width={0.88} height={0.52}>
            {side === -1 ? <ScreenLog scale={0.38} /> : <ScreenChart scale={0.38} />}
          </PulsingScreen>
        </group>
      ))}
      {/* Keyboard */}
      <mesh position={[0, 1.05, 0.18]} castShadow>
        <boxGeometry args={[0.62, 0.03, 0.24]} />
        <meshStandardMaterial color={COLORS.plasticMatte} roughness={0.8} metalness={0} />
      </mesh>
    </group>
  )
}

/** Coffee machine — the break corner, paired with the plant. */
export function CoffeeMachine() {
  const ledRef = useRef<MeshStandardMaterial>(null)

  useFrame((state) => {
    if (!ledRef.current) return
    const t = state.clock.elapsedTime
    ledRef.current.emissiveIntensity = 1.0 + Math.sin(t * 1.5) * 0.3
  })

  return (
    <group position={LAYOUT.coffeeMachine.position} rotation={[0, LAYOUT.coffeeMachine.rotationY, 0]}>
      <ContactShadow scale={1.0} opacity={0.3} />
      {/* Matte plastic body — appliances aren't chrome */}
      <mesh position={[0, 0.6, 0]} castShadow>
        <boxGeometry args={[0.6, 1.2, 0.5]} />
        <meshStandardMaterial color={COLORS.plasticMatte} roughness={0.8} metalness={0.05} />
      </mesh>
      {/* Top section — brushed steel cap for material contrast */}
      <mesh position={[0, 1.25, 0]} castShadow>
        <boxGeometry args={[0.65, 0.15, 0.55]} />
        <meshStandardMaterial color={COLORS.aluDark} roughness={0.4} metalness={0.7} />
      </mesh>
      {/* Spout */}
      <mesh position={[0, 0.95, 0.28]} castShadow>
        <boxGeometry args={[0.1, 0.15, 0.1]} />
        <meshStandardMaterial color={COLORS.aluDark} roughness={0.45} metalness={0.6} />
      </mesh>
      {/* Drip tray */}
      <mesh position={[0, 0.25, 0.15]} castShadow>
        <boxGeometry args={[0.5, 0.04, 0.2]} />
        <meshStandardMaterial color={COLORS.steelPainted} roughness={0.5} metalness={0.6} />
      </mesh>
      {/* Cup waiting on the tray — ceramic */}
      <mesh position={[0.08, 0.315, 0.15]} castShadow>
        <cylinderGeometry args={[0.032, 0.028, 0.07, 10]} />
        <meshStandardMaterial color={COLORS.ceramic} roughness={0.75} metalness={0} />
      </mesh>
      {/* Power LED */}
      <mesh position={[0.2, 0.7, 0.26]}>
        <sphereGeometry args={[0.02, 8, 8]} />
        <meshStandardMaterial
          ref={ledRef}
          color={COLORS.primary}
          emissive={COLORS.primary}
          emissiveIntensity={1.0}
          roughness={0.2}
        />
      </mesh>
    </group>
  )
}

/** Window — daylight panel set into the right wall above the ops bench. */
export function Window() {
  const matRef = useRef<MeshStandardMaterial>(null)

  useFrame((state) => {
    if (!matRef.current) return
    const t = state.clock.elapsedTime
    // Very subtle intensity drift — like clouds passing
    matRef.current.emissiveIntensity =
      ANIM.windowLightIntensity + Math.sin(t * 0.1) * 0.03
  })

  return (
    <group position={LAYOUT.window.position} rotation={[0, LAYOUT.window.rotationY, 0]}>
      <mesh position={[0, 0, 0]} castShadow>
        <boxGeometry args={[3, 2.5, 0.08]} />
        <meshStandardMaterial color={COLORS.aluDark} roughness={0.45} metalness={0.7} />
      </mesh>
      {/* Glass — emissive, suggesting daylight outside. Double-sided so the
          pane reads from every orbit angle instead of a black slab from behind */}
      <mesh position={[0, 0, 0.05]}>
        <planeGeometry args={[2.7, 2.2]} />
        <meshStandardMaterial
          ref={matRef}
          color={COLORS.window}
          emissive={ANIM.windowLightColor}
          emissiveIntensity={ANIM.windowLightIntensity}
          roughness={0.1}
          metalness={0.05}
          side={DoubleSide}
        />
      </mesh>
      {/* Cross frame — mullions */}
      <mesh position={[0, 0, 0.06]}>
        <boxGeometry args={[0.04, 2.2, 0.02]} />
        <meshStandardMaterial color={COLORS.aluDark} roughness={0.45} metalness={0.7} />
      </mesh>
      <mesh position={[0, 0, 0.06]}>
        <boxGeometry args={[2.7, 0.04, 0.02]} />
        <meshStandardMaterial color={COLORS.aluDark} roughness={0.45} metalness={0.7} />
      </mesh>
      {/* Roller-blind housing inside the frame top — finishes the window
          without dimming the daylight story */}
      <mesh position={[0, 1.19, 0.07]} castShadow>
        <boxGeometry args={[2.72, 0.09, 0.08]} />
        <meshStandardMaterial color="#333a40" roughness={0.85} metalness={0.05} />
      </mesh>
      {/* Sill — walnut, catches the daylight */}
      <mesh position={[0, -1.32, 0.12]} castShadow>
        <boxGeometry args={[3.3, 0.05, 0.2]} />
        <meshStandardMaterial color={COLORS.walnut} roughness={0.45} metalness={0.04} />
      </mesh>
    </group>
  )
}

/** Rug — soft matte oval under the workstation zone, breaks up the floor. */
export function Rug() {
  return (
    <group position={LAYOUT.rug.position}>
      <mesh position={[0, 0, 0]} receiveShadow>
        <cylinderGeometry args={[2.6, 2.6, 0.02, 40]} />
        <meshStandardMaterial color={COLORS.rug} roughness={0.97} metalness={0} />
      </mesh>
      {/* Woven border ring — a flat lighter band that gives the rug a
          finished edge instead of a stamped disc */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0105, 0]}>
        <ringGeometry args={[2.36, 2.48, 48]} />
        <meshStandardMaterial color="#39443c" roughness={0.95} metalness={0} />
      </mesh>
    </group>
  )
}

/** Potted plant — organic green in the break corner. */
export function Plant() {
  return (
    <group position={LAYOUT.plant.position}>
      <ContactShadow scale={1.1} opacity={0.34} />
      {/* Pot — unglazed ceramic */}
      <mesh position={[0, 0.25, 0]} castShadow>
        <cylinderGeometry args={[0.28, 0.35, 0.5, 14]} />
        <meshStandardMaterial color="#3d4348" roughness={0.8} metalness={0.02} />
      </mesh>
      {/* Foliage — stacked cones, stylized to match the primitive look */}
      <mesh position={[0, 0.85, 0]} castShadow>
        <coneGeometry args={[0.45, 0.9, 10]} />
        <meshStandardMaterial color={COLORS.plantFoliage} roughness={0.9} metalness={0} />
      </mesh>
      <mesh position={[0, 1.35, 0]} castShadow>
        <coneGeometry args={[0.32, 0.7, 10]} />
        <meshStandardMaterial color={COLORS.plantFoliage} roughness={0.9} metalness={0} />
      </mesh>
    </group>
  )
}

/** Wall shelf — two boards with books, a box and a spare cable coil. */
export function Shelf() {
  const books: Array<[number, number, number, string]> = [
    [-0.5, 0.26, 0.05, '#5a4a3b'],
    [-0.43, 0.22, 0.05, '#4a5a66'],
    [-0.36, 0.27, 0.05, '#4e5e50'],
    [-0.28, 0.2, 0.05, '#6b5a4a'],
  ]
  return (
    <group position={LAYOUT.shelf.position}>
      {[0, -0.7].map((y) => (
        <mesh key={y} position={[0.12, y, 0]} castShadow>
          <boxGeometry args={[0.25, 0.05, 1.6]} />
          <meshStandardMaterial color={COLORS.aluDark} roughness={0.5} metalness={0.55} />
        </mesh>
      ))}
      {/* Book row on the upper board */}
      {books.map(([z, h, , c], i) => (
        <mesh key={`b${i}`} position={[0.12, h / 2 + 0.025, z]} castShadow>
          <boxGeometry args={[0.17, h, 0.05]} />
          <meshStandardMaterial color={c} roughness={0.8} metalness={0} />
        </mesh>
      ))}
      {/* Storage box on the upper board, far end */}
      <mesh position={[0.12, 0.15, 0.45]} castShadow>
        <boxGeometry args={[0.16, 0.18, 0.22]} />
        <meshStandardMaterial color={COLORS.shelfItem} roughness={0.75} metalness={0.05} />
      </mesh>
      {/* Coiled cable on the lower board */}
      <mesh position={[0.12, -0.63, 0.4]} rotation={[Math.PI / 2, 0, 0]} castShadow>
        <torusGeometry args={[0.08, 0.022, 8, 20]} />
        <meshStandardMaterial color="#20262a" roughness={0.7} metalness={0.1} />
      </mesh>
      <mesh position={[0.12, -0.57, -0.4]} castShadow>
        <boxGeometry args={[0.18, 0.26, 0.26]} />
        <meshStandardMaterial color={COLORS.shelfItem} roughness={0.75} metalness={0.05} />
      </mesh>
    </group>
  )
}

/**
 * Credenza — low archive cabinet grounding the wall beneath the shelf.
 * The shelf floated on blank plaster before; now the back-left corner
 * reads as furnished storage, which an operations floor would have.
 */
function Credenza() {
  return (
    <group position={[-6.16, 0, -3.15]}>
      {/* Recessed plinth */}
      <mesh position={[0, 0.06, 0]} castShadow>
        <boxGeometry args={[0.36, 0.12, 1.56]} />
        <meshStandardMaterial color={COLORS.seamDark} roughness={0.85} metalness={0.05} />
      </mesh>
      {/* Body — painted steel */}
      <mesh position={[0, 0.42, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.42, 0.6, 1.7]} />
        <meshStandardMaterial color={COLORS.steelPainted} roughness={0.55} metalness={0.4} />
      </mesh>
      {/* Top slab */}
      <mesh position={[0, 0.735, 0]} castShadow>
        <boxGeometry args={[0.46, 0.03, 1.76]} />
        <meshStandardMaterial color={COLORS.aluDark} roughness={0.5} metalness={0.55} />
      </mesh>
      {/* Door seams + pulls on the room-facing side */}
      {[-0.42, 0.42].map((z) => (
        <mesh key={`s${z}`} position={[0.212, 0.42, z]}>
          <boxGeometry args={[0.006, 0.52, 0.012]} />
          <meshStandardMaterial color={COLORS.seamDark} roughness={0.8} metalness={0.1} />
        </mesh>
      ))}
      {[-0.21, 0.21].map((z) => (
        <mesh key={`h${z}`} position={[0.218, 0.58, z]}>
          <boxGeometry args={[0.02, 0.02, 0.14]} />
          <meshStandardMaterial color={COLORS.aluminum} roughness={0.4} metalness={0.8} />
        </mesh>
      ))}
      {/* Archive box on top — quiet storage detail */}
      <mesh position={[0.02, 0.83, 0.52]} rotation={[0, 0.08, 0]} castShadow>
        <boxGeometry args={[0.3, 0.16, 0.38]} />
        <meshStandardMaterial color="#4a4438" roughness={0.85} metalness={0} />
      </mesh>
    </group>
  )
}

/** Wall poster — framed green-on-dark art on the back wall, right of the desk. */
export function Poster() {
  return (
    <group position={LAYOUT.poster.position}>
      <mesh castShadow>
        <boxGeometry args={[1.3, 1.7, 0.05]} />
        <meshStandardMaterial color={COLORS.aluDark} roughness={0.5} metalness={0.55} />
      </mesh>
      <mesh position={[0, 0, 0.03]}>
        <planeGeometry args={[1.15, 1.55]} />
        <meshStandardMaterial color={COLORS.posterArt} roughness={0.85} metalness={0} />
      </mesh>
      {/* Minimal "N" mark — two emissive strokes, echoes the app logo */}
      <mesh position={[-0.18, 0, 0.04]}>
        <planeGeometry args={[0.07, 0.8]} />
        <meshStandardMaterial color={COLORS.primary} emissive={COLORS.primary} emissiveIntensity={0.7} roughness={0.4} />
      </mesh>
      <mesh position={[0, 0, 0.04]} rotation={[0, 0, 0.45]}>
        <planeGeometry args={[0.07, 0.85]} />
        <meshStandardMaterial color={COLORS.primary} emissive={COLORS.primary} emissiveIntensity={0.7} roughness={0.4} />
      </mesh>
      <mesh position={[0.18, 0, 0.04]}>
        <planeGeometry args={[0.07, 0.8]} />
        <meshStandardMaterial color={COLORS.primary} emissive={COLORS.primary} emissiveIntensity={0.7} roughness={0.4} />
      </mesh>
    </group>
  )
}

/** All furniture assembled as a single group for easy composition. */
export function Furniture() {
  return (
    <group>
      <Floor />
      <WallBack />
      <WallLeft />
      <WallRight />
      <Ceiling />
      <Baseboards />
      <FloorDetails />
      <WallArchitecture />
      <CeilingFixtures />
      <Desk />
      <MonitorArray />
      <KeyboardLed />
      <DeskLamp />
      <Chair position={LAYOUT.chair.position} onRug />
      <Chair position={LAYOUT.opsChair.position} rotationY={LAYOUT.opsChair.rotationY} />
      <Whiteboard />
      <ForgeRacks />
      <OpsBench />
      <CoffeeMachine />
      <Window />
      <Rug />
      <Plant />
      <Shelf />
      <Credenza />
      <Poster />
    </group>
  )
}
