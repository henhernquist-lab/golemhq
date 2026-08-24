'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import { COLORS, STATE_LIGHTS, ANIM } from './constants'
import { getBreathingOffset, getVisualState, getVisualPose, lerpPose, NEUTRAL_POSE, type ActivityPose } from './animations'
import type { VisualState } from './types'
import { useWalkingController, getWalkingAnimation } from './walking-controller'
import type { RoomStore } from './room-state'
import { useActivitySnapshot } from './room-state'
import type { Position, Activity } from './types'

// ───────────────────────────────────────────────────────────────────
// CharacterController — the Golem.
//
// The character does NOT decide what to do. The workspace pipeline
// (ActivityManager + RoomStore) sets an (activity, stationId) pair;
// this component interprets it via getVisualState()/getVisualPose()
// and renders the result:
//   1. Reads activity + station from the store each frame
//   2. Interprets the visual state (idle/thinking/planning/coding/
//      running/waiting/success/error)
//   3. Lerps smoothly toward that state's pose — states BLEND
//   4. Drives visor/chest/back-core emissives through per-state light
//      specs with slow, restrained modulation
//
// Zero React re-renders per frame — everything moves via refs in useFrame.
// ───────────────────────────────────────────────────────────────────

/** Real context shown in the click mini-HUD and speech bubble — no filler. */
export interface WorkerInfo {
  /** Which surface opened The Room (drive/cruise/learn/chat), if any. */
  surface?: string
  /** That surface's run state at entry. */
  state?: 'working' | 'idle'
  /** Top model from today's real usage log. */
  topModel?: string
  /** One-line usage summary, e.g. "DeepSeek V4 Pro · 34 req today". */
  modelLine?: string
  /** From the shared /api/activity/recent source — same feed as the homepage
   *  Live Activity widget, e.g. "Drive · DeepSeek V4 Pro · 2m ago". */
  recentActivityLine?: string
  /** Real reason from the most recent failure (Cruise run error text), shown
   *  in the speech bubble during the error state. Undefined when there's no
   *  failure or the failed run recorded no reason — never a fabricated string. */
  errorReason?: string
  /** Active mission, straight from /api/missions: "repo · goal". Undefined
   *  when no mission is in flight — never a placeholder. */
  missionLine?: string
  /** The running task's real title from mission_events payloads. Undefined
   *  when no task event carries one. */
  taskLine?: string
}

interface CharacterControllerProps {
  store: RoomStore
  walker: ReturnType<typeof useWalkingController>
  spawnPosition?: Position
  info?: WorkerInfo
  /** Fired when the character model itself is clicked (opens the worker HUD). */
  onCharacterClick?: () => void
}

export function CharacterController({
  store,
  walker,
  spawnPosition = [0, 0, -0.2],
  info,
  onCharacterClick,
}: CharacterControllerProps) {
  const groupRef = useRef<THREE.Group>(null)
  const headRef = useRef<THREE.Group>(null)
  const leftArmRef = useRef<THREE.Group>(null)
  const rightArmRef = useRef<THREE.Group>(null)
  const leftLegRef = useRef<THREE.Group>(null)
  const rightLegRef = useRef<THREE.Group>(null)
  const bodyRef = useRef<THREE.Group>(null)

  // Current pose (lerped each frame toward target)
  const currentPoseRef = useRef<ActivityPose>({ ...NEUTRAL_POSE })

  // Emissive materials driven per visual state
  const visorMatRef = useRef<THREE.MeshStandardMaterial>(null)
  const stripeMatRef = useRef<THREE.MeshStandardMaterial>(null)
  const coreMatRef = useRef<THREE.MeshStandardMaterial>(null)
  const tmpColor = useMemo(() => new THREE.Color(), [])

  // Status label visibility
  const { activity, label } = useActivitySnapshot(store)
  const showLabel = activity !== 'walking'

  // ── Speech-bubble fragments — real state only, no filler ────────
  const fragments = useMemo(() => {
    // In the error state the bubble shows the real failure reason (if the
    // failed run recorded one) alongside the "Stuck" label — nothing else,
    // and never a fabricated detail when no reason exists.
    if (activity === 'error') {
      const f = [label || 'Stuck']
      if (info?.errorReason) f.push(info.errorReason)
      return f
    }
    const f: string[] = []
    if (label) f.push(label)
    if (info?.missionLine) f.push(info.missionLine)
    if (info?.taskLine) f.push(info.taskLine)
    if (info?.surface) {
      f.push(`${info.surface} session · ${info.state === 'working' ? 'active' : 'idle'}`)
    }
    if (info?.modelLine) f.push(info.modelLine)
    if (info?.recentActivityLine) f.push(info.recentActivityLine)
    return f.length > 0 ? f : ['Idle']
  }, [label, info, activity])

  // Render side uses modulo, so a stale index is always safe when the
  // fragment list shrinks — no sync reset needed.
  const [fragIdx, setFragIdx] = useState(0)
  useEffect(() => {
    if (fragments.length < 2) return
    const id = setInterval(() => setFragIdx((i) => i + 1), 4000)
    return () => clearInterval(id)
  }, [fragments])

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation()
    onCharacterClick?.()
  }

  // Initial position comes from the <group position={spawnPosition}> prop —
  // no ref sync needed (and refs are null during the first render anyway).

  // R3F's delta argument, not clock.getDelta() — getDelta() measures since
  // the LAST getDelta() call anywhere, and several useFrame callbacks share
  // the clock, so each caller saw a near-zero slice (walking barely moved).
  useFrame((state, delta) => {
    if (!groupRef.current) return
    const t = state.clock.elapsedTime

    // ── Walking ──────────────────────────────────────────────────
    const isWalking = walker.tick(delta, groupRef.current)
    const currentActivity = store.getActivity()

    // ── Pose computation ─────────────────────────────────────────
    // Agent 1's visual-state contract: interpret (activity, station)
    // into a VisualState, then read that state's target pose. The
    // lerp below is what makes state changes BLEND, never snap.
    let targetPose: ActivityPose
    let visualState: VisualState

    if (isWalking || currentActivity === 'walking') {
      visualState = 'walking'
      // Walking pose — legs swing, arms swing, body bob
      const walkAnim = getWalkingAnimation(t)
      targetPose = {
        headY: Math.sin(t * 0.5) * 0.05,
        headX: 0,
        headRoll: 0,
        leftArmX: walkAnim.leftArmRotation,
        rightArmX: walkAnim.rightArmRotation,
        leftArmZ: 0,
        rightArmZ: 0,
        leftArmY: 0,
        rightArmY: 0,
        bodyY: walkAnim.bodyBob,
        legsVisible: true,
        leftLegX: walkAnim.leftLegRotation,
        rightLegX: walkAnim.rightLegRotation,
        bodyLeanX: 0.03,
      }
    } else {
      visualState = getVisualState(currentActivity, store.character.stationId)
      const elapsedInState = store.character.activityElapsed
      targetPose = getVisualPose(visualState, t, elapsedInState)
    }

    // Breathing — always layered on top
    const breathing = getBreathingOffset(t)
    targetPose.bodyY += breathing

    // Lerp current pose toward target for smooth transitions
    const transitionSpeed = store.character.transitionProgress < 1
      ? 0.08 + store.character.transitionProgress * 0.04
      : 0.06
    currentPoseRef.current = lerpPose(currentPoseRef.current, targetPose, transitionSpeed)
    const pose = currentPoseRef.current

    // ── Apply pose to skeleton ───────────────────────────────────
    if (headRef.current) {
      headRef.current.rotation.y = pose.headY
      headRef.current.rotation.x = pose.headX
      headRef.current.rotation.z = pose.headRoll
    }

    if (leftArmRef.current) {
      leftArmRef.current.rotation.x = pose.leftArmX
      leftArmRef.current.rotation.z = pose.leftArmZ
      leftArmRef.current.rotation.y = pose.leftArmY
    }
    if (rightArmRef.current) {
      rightArmRef.current.rotation.x = pose.rightArmX
      rightArmRef.current.rotation.z = pose.rightArmZ
      rightArmRef.current.rotation.y = pose.rightArmY
    }

    if (leftLegRef.current) {
      leftLegRef.current.visible = pose.legsVisible
      leftLegRef.current.rotation.x = pose.leftLegX
    }
    if (rightLegRef.current) {
      rightLegRef.current.visible = pose.legsVisible
      rightLegRef.current.rotation.x = pose.rightLegX
    }

    if (bodyRef.current) {
      bodyRef.current.position.y = pose.bodyY
      bodyRef.current.rotation.x = pose.bodyLeanX
    }

    // ── Emissive driver — visor, chest stripe, back core ─────────
    // Per-state base from STATE_LIGHTS plus slow low-amplitude
    // modulation; every channel eases toward its target so light
    // transitions blend with the pose.
    const spec = STATE_LIGHTS[visualState]
    let colorTarget = spec.color
    let intensityTarget = spec.intensity

    switch (visualState) {
      case 'thinking':
      case 'planning':
        intensityTarget += Math.sin(t * 1.3) * 0.05 // quiet shimmer of attention
        break
      case 'coding':
        intensityTarget += Math.sin(t * 2.2) * 0.03
        break
      case 'running':
        intensityTarget += Math.sin(t * 3) * 0.06
        break
      case 'waiting':
        intensityTarget += Math.sin(t * 0.4) * 0.08 // slow dim breath
        break
      case 'success': {
        const env = Math.exp(-store.character.activityElapsed / ANIM.successFlashDecay)
        intensityTarget = 0.85 + env
        colorTarget = '#54e88a'
        break
      }
      case 'error': {
        intensityTarget = 0.9 + Math.sin(t * 6) * 0.22
        // Peaks lean toward red, then relax back — restrained warning
        colorTarget = Math.sin(t * 6) > 0.55 ? '#ff6a3d' : spec.color
        break
      }
    }

    if (visorMatRef.current) {
      visorMatRef.current.emissive.lerp(tmpColor.set(colorTarget), 0.08)
      visorMatRef.current.emissiveIntensity +=
        (intensityTarget - visorMatRef.current.emissiveIntensity) * 0.12
    }
    // Chest stripe mirrors the visor at half strength
    if (stripeMatRef.current) {
      stripeMatRef.current.emissive.lerp(tmpColor.set(colorTarget), 0.08)
      stripeMatRef.current.emissiveIntensity +=
        (intensityTarget * 0.5 - stripeMatRef.current.emissiveIntensity) * 0.12
    }
    // Back core — status lamp: blue-white while working, green ready,
    // soft blink in error, white-green flash on success
    if (coreMatRef.current) {
      const working =
        visualState === 'thinking' || visualState === 'planning' ||
        visualState === 'coding' || visualState === 'running'
      let coreColor = working ? '#bcd8ff' : COLORS.primaryGlow
      let coreIntensity = 0.7
      if (visualState === 'error') {
        coreColor = '#ff5a3d'
        const blink = Math.sin(t * Math.PI * 2 * ANIM.statusBlinkHz) > 0 ? 1 : 0.15
        coreIntensity = 0.9 * blink
      } else if (visualState === 'success') {
        coreColor = '#aef5c8'
        coreIntensity = 0.7 + Math.exp(-store.character.activityElapsed / ANIM.successFlashDecay) * 1.1
      }
      coreMatRef.current.emissive.lerp(tmpColor.set(coreColor), 0.15)
      coreMatRef.current.emissiveIntensity +=
        (coreIntensity - coreMatRef.current.emissiveIntensity) * (visualState === 'error' ? 0.3 : 0.12)
    }

    // ── Root position: lerp Y for sit/stand, keep XZ from walker ─
    if (!isWalking) {
      const targetRootY = spawnPosition[1] + (pose.legsVisible ? 0 : 0)
      groupRef.current.position.y = THREE.MathUtils.lerp(
        groupRef.current.position.y,
        targetRootY,
        0.08,
      )
    }
  })

  return (
    <group
      ref={groupRef}
      position={spawnPosition}
      onClick={handleClick}
      onPointerOver={() => { document.body.style.cursor = 'pointer' }}
      onPointerOut={() => { document.body.style.cursor = 'auto' }}
    >
      {/* Speech bubble — rotates through real status fragments */}
      {showLabel && (
        <Html
          position={[0, 2.35, 0]}
          center
          distanceFactor={8}
          zIndexRange={[10, 0]}
          style={{ pointerEvents: 'none' }}
        >
          <SpeechBubble text={fragments[fragIdx % fragments.length]} activity={activity} />
        </Html>
      )}

      {/* The click mini-HUD renders screen-space in Scene's overlay layer —
          a drei <Html> mounted conditionally after initial mount fails to
          portal its children, and a fixed panel is more readable anyway. */}

      {/* Body group — breathing + lean moves this, not the root.
          Silhouette (pass 3): hip mass, chest plate and neck break the
          pill shape into shoulders/torso/hips; slim limbs + hand/foot
          caps read as a designed figure from every orbit angle. */}
      <group ref={bodyRef}>
        {/* Pelvis / hip block */}
        <mesh position={[0, 0.62, 0]} castShadow>
          <boxGeometry args={[0.46, 0.28, 0.36]} />
          <meshStandardMaterial color={COLORS.characterJoint} roughness={0.55} metalness={0.25} />
        </mesh>

        {/* Torso — satin teal capsule */}
        <mesh position={[0, 1.1, 0]} castShadow>
          <capsuleGeometry args={[0.35, 0.6, 8, 16]} />
          <meshStandardMaterial color={COLORS.characterBody} roughness={0.5} metalness={0.15} />
        </mesh>

        {/* Chest plate — slightly lighter shell over the torso core */}
        <mesh position={[0, 1.3, 0.3]} castShadow>
          <boxGeometry args={[0.5, 0.34, 0.1]} />
          <meshStandardMaterial color="#4a7c8c" roughness={0.45} metalness={0.2} />
        </mesh>

        {/* Chest status stripe — emissive tracks the visual state */}
        <mesh position={[0, 1.26, 0.355]}>
          <boxGeometry args={[0.42, 0.03, 0.02]} />
          <meshStandardMaterial
            ref={stripeMatRef}
            color={COLORS.characterAccent}
            emissive={COLORS.characterAccent}
            emissiveIntensity={0.45}
            roughness={0.3}
            metalness={0}
          />
        </mesh>

        {/* Back core module with status lamp — carries the state when
            the camera is behind the worker */}
        <mesh position={[0, 1.42, -0.33]} castShadow>
          <boxGeometry args={[0.18, 0.13, 0.06]} />
          <meshStandardMaterial color={COLORS.characterJoint} roughness={0.45} metalness={0.3} />
        </mesh>
        <mesh position={[0, 1.42, -0.365]} rotation={[0, Math.PI, 0]}>
          <planeGeometry args={[0.13, 0.028]} />
          <meshStandardMaterial
            ref={coreMatRef}
            color={COLORS.primaryGlow}
            emissive={COLORS.primaryGlow}
            emissiveIntensity={0.7}
            roughness={0.2}
            metalness={0}
          />
        </mesh>

        {/* Neck */}
        <mesh position={[0, 1.66, 0]}>
          <cylinderGeometry args={[0.09, 0.09, 0.09, 12]} />
          <meshStandardMaterial color={COLORS.characterJoint} roughness={0.45} metalness={0.3} />
        </mesh>

        {/* Head group — rotates for look-around */}
        <group ref={headRef} position={[0, 1.75, 0]}>
          {/* Skull — brushed silver so rim light shapes it */}
          <mesh castShadow>
            <sphereGeometry args={[0.27, 24, 24]} />
            <meshStandardMaterial color={COLORS.characterHead} roughness={0.38} metalness={0.65} />
          </mesh>
          {/* Visor — a curved sphere-segment hugging only the FRONT of the
              head (phi arc centered on +Z, a band at eye level). The old flat
              plane sat inside the skull and its wide edges poked out the sides
              as a green arc; a front-only segment reads as a visor from the
              front and vanishes edge-on from behind. Radius is just proud of
              the head so it never z-fights the skull. Emissive color/intensity
              are driven per visual state via visorMatRef. */}
          <mesh>
            <sphereGeometry args={[0.28, 24, 16, Math.PI / 4, Math.PI / 2, 1.14, 0.46]} />
            <meshStandardMaterial
              ref={visorMatRef}
              color={COLORS.monitorScreen}
              emissive={COLORS.primary}
              emissiveIntensity={0.75}
              roughness={0.15}
              metalness={0.2}
              side={THREE.DoubleSide}
            />
          </mesh>
        </group>

        {/* Left arm — pivots from the shoulder; cap sphere covers the joint */}
        <group ref={leftArmRef} position={[-0.42, 1.35, 0]}>
          <mesh castShadow>
            <sphereGeometry args={[0.115, 14, 14]} />
            <meshStandardMaterial color={COLORS.characterJoint} roughness={0.45} metalness={0.3} />
          </mesh>
          <mesh position={[0, -0.3, 0]} castShadow>
            <capsuleGeometry args={[0.075, 0.48, 6, 12]} />
            <meshStandardMaterial color={COLORS.characterLimb} roughness={0.55} metalness={0.1} />
          </mesh>
          <mesh position={[0, -0.62, 0]} castShadow>
            <sphereGeometry args={[0.085, 12, 12]} />
            <meshStandardMaterial color={COLORS.characterJoint} roughness={0.5} metalness={0.2} />
          </mesh>
        </group>

        {/* Right arm — pivots from the shoulder */}
        <group ref={rightArmRef} position={[0.42, 1.35, 0]}>
          <mesh castShadow>
            <sphereGeometry args={[0.115, 14, 14]} />
            <meshStandardMaterial color={COLORS.characterJoint} roughness={0.45} metalness={0.3} />
          </mesh>
          <mesh position={[0, -0.3, 0]} castShadow>
            <capsuleGeometry args={[0.075, 0.48, 6, 12]} />
            <meshStandardMaterial color={COLORS.characterLimb} roughness={0.55} metalness={0.1} />
          </mesh>
          <mesh position={[0, -0.62, 0]} castShadow>
            <sphereGeometry args={[0.085, 12, 12]} />
            <meshStandardMaterial color={COLORS.characterJoint} roughness={0.5} metalness={0.2} />
          </mesh>
        </group>

        {/* Left leg — visible when standing; foot plate grounds the stance */}
        <group ref={leftLegRef} position={[-0.18, 0.65, 0]}>
          <mesh position={[0, -0.32, 0]} castShadow>
            <capsuleGeometry args={[0.11, 0.52, 6, 12]} />
            <meshStandardMaterial color={COLORS.characterLimb} roughness={0.55} metalness={0.1} />
          </mesh>
          <mesh position={[0, -0.63, 0.04]} castShadow>
            <boxGeometry args={[0.15, 0.06, 0.22]} />
            <meshStandardMaterial color={COLORS.characterJoint} roughness={0.5} metalness={0.25} />
          </mesh>
        </group>

        {/* Right leg — visible when standing */}
        <group ref={rightLegRef} position={[0.18, 0.65, 0]}>
          <mesh position={[0, -0.32, 0]} castShadow>
            <capsuleGeometry args={[0.11, 0.52, 6, 12]} />
            <meshStandardMaterial color={COLORS.characterLimb} roughness={0.55} metalness={0.1} />
          </mesh>
          <mesh position={[0, -0.63, 0.04]} castShadow>
            <boxGeometry args={[0.15, 0.06, 0.22]} />
            <meshStandardMaterial color={COLORS.characterJoint} roughness={0.5} metalness={0.25} />
          </mesh>
        </group>
      </group>
    </group>
  )
}

// ── Speech Bubble ──────────────────────────────────────────────────

function SpeechBubble({ text, activity }: { text: string; activity: Activity }) {
  const colorClass =
    activity === 'error'
      ? 'text-warning'
      : activity === 'celebrating'
        ? 'text-primary'
        : activity === 'thinking'
          ? 'text-blue-300/80'
          : 'text-foreground/85'

  const borderColor = activity === 'error' ? 'rgba(255,154,61,0.55)' : 'rgba(58,158,96,0.4)'

  return (
    <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <div
        key={text}
        style={{
          background: 'rgba(10,13,15,0.92)',
          border: `1px solid ${borderColor}`,
          borderRadius: '10px',
          padding: '4px 12px',
          fontFamily: 'monospace',
          fontSize: '12px',
          whiteSpace: 'nowrap',
          backdropFilter: 'blur(8px)',
          userSelect: 'none',
          animation: 'roomBubbleIn 0.35s ease',
        }}
        className={colorClass}
      >
        {text}
      </div>
      {/* Tail */}
      <div
        style={{
          width: 0,
          height: 0,
          borderLeft: '5px solid transparent',
          borderRight: '5px solid transparent',
          borderTop: `6px solid ${borderColor}`,
          marginTop: '-1px',
        }}
      />
      <style>{`@keyframes roomBubbleIn { from { opacity: 0; transform: translateY(3px); } to { opacity: 1; transform: translateY(0); } }`}</style>
    </div>
  )
}

