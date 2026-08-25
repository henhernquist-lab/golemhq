'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import { COLORS, STATE_LIGHTS, ANIM } from './constants'
import {
  getBreathingOffset,
  getVisualState,
  getVisualPose,
  toStandingPose,
  getGlanceMotion,
  lerpPose,
  NEUTRAL_POSE,
  NO_GLANCE,
  type ActivityPose,
  type GlanceMotion,
} from './animations'
import type { VisualState } from './types'
import { useWalkingController, getWalkingAnimation } from './walking-controller'
import type { RoomStore } from './room-state'
import { useActivitySnapshot } from './room-state'
import { ContactShadow } from './contact-shadow'
import { golemGeometries, golemMaterials, HERO_VARIANT, type GolemVariant } from './character-resources'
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
//   3. Lerps smoothly toward that state's pose — states BLEND, with a
//      delta-normalized exponential factor so the feel is identical at
//      any framerate
//   4. Layers getGlanceMotion() ON TOP of the pose — small infrequent
//      attention movements (saccades, side-glances) that ease in and
//      out through the same blender
//   5. Drives visor/chest/back-core emissives through per-state light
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
  /** Hero only — crew figures never walk and omit this. */
  walker?: ReturnType<typeof useWalkingController>
  spawnPosition?: Position
  info?: WorkerInfo
  /** Fired when the character model itself is clicked (opens the worker HUD). */
  onCharacterClick?: () => void
  /** Hover feedback for the pointer — brightens the emissives slightly. */
  onHoverChange?: (hovered: boolean) => void
  /** True while the pointer is over Golem — soft emissive lift. */
  highlighted?: boolean
  /**
   * Deterministic per-figure variation (proportions + oscillator phase).
   * Omitted → the hero Golem, unvaried.
   */
  variant?: GolemVariant
  /** Face this way when placed (crew figures stand at an assigned spot). */
  rotationY?: number
  /**
   * Crew mode — drive activity/station directly instead of through the
   * store + walking controller. Crew figures never walk; they own one
   * fixed spot and their state comes from real agent live data.
   */
  activityOverride?: Activity | null
  stationOverride?: string | null
  /**
   * Speech-bubble gate. DOM overlays cost real frame budget, so a figure
   * renders its bubble only when something justifies it: the hero always;
   * crew figures only while active, selected or hovered (see WorkerCrew).
   */
  bubbleVisible?: boolean
  /** Explicit bubble lines (crew mode). Falls back to the derived fragments. */
  bubbleLines?: string[] | null
}

export function CharacterController({
  store,
  walker,
  spawnPosition = [0, 0, -0.2],
  info,
  onCharacterClick,
  onHoverChange,
  highlighted = false,
  variant = HERO_VARIANT,
  rotationY = 0,
  activityOverride = null,
  stationOverride = null,
  bubbleVisible = true,
  bubbleLines = null,
}: CharacterControllerProps) {
  const groupRef = useRef<THREE.Group>(null)
  const headRef = useRef<THREE.Group>(null)
  const leftArmRef = useRef<THREE.Group>(null)
  const rightArmRef = useRef<THREE.Group>(null)
  const leftLegRef = useRef<THREE.Group>(null)
  const rightLegRef = useRef<THREE.Group>(null)
  const legsRigRef = useRef<THREE.Group>(null)
  const bodyRef = useRef<THREE.Group>(null)

  // Current pose (lerped each frame toward target)
  const currentPoseRef = useRef<ActivityPose>({ ...NEUTRAL_POSE })
  // Smoothed additive gaze — glances ease in/out, never snap
  const glanceRef = useRef<GlanceMotion>({ ...NO_GLANCE })
  // Smoothed hover boost 0→1
  const hoverBoostRef = useRef(0)

  // Emissive materials driven per visual state
  const visorMatRef = useRef<THREE.MeshStandardMaterial>(null)
  const stripeMatRef = useRef<THREE.MeshStandardMaterial>(null)
  const sparkMatRef = useRef<THREE.MeshStandardMaterial>(null)
  const coreMatRef = useRef<THREE.MeshStandardMaterial>(null)
  const tmpColor = useMemo(() => new THREE.Color(), [])

  // Status label visibility
  const { activity: storeActivity, label } = useActivitySnapshot(store)
  const activity = activityOverride ?? storeActivity
  const showLabel = activity !== 'walking'

  // ── Speech-bubble fragments — real state only, no filler ────────
  const fragments = useMemo(() => {
    // Crew mode supplies its lines directly — real agent context only.
    if (bubbleLines) return bubbleLines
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
    return f.length > 0 ? f : ['Idle']
  }, [bubbleLines, label, info, activity])

  // Render side uses modulo, so a stale index is always safe when the
  // fragment list shrinks — no sync reset needed.
  const [fragIdx, setFragIdx] = useState(0)
  useEffect(() => {
    if (fragments.length < 2) return
    const id = setInterval(() => setFragIdx((i) => i + 1), 6000)
    return () => clearInterval(id)
  }, [fragments])

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation()
    onCharacterClick?.()
  }

  const handleOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    document.body.style.cursor = 'pointer'
    onHoverChange?.(true)
  }

  const handleOut = () => {
    document.body.style.cursor = ''
    onHoverChange?.(false)
  }

  // Initial position comes from the <group position={spawnPosition}> prop —
  // no ref sync needed (and refs are null during the first render anyway).

  // R3F's delta argument, not clock.getDelta() — getDelta() measures since
  // the LAST getDelta() call anywhere, and several useFrame callbacks share
  // the clock, so each caller saw a near-zero slice (walking barely moved).
  // Crew-mode elapsed clock + change detection (activity switches reset it,
  // exactly like the store does for the hero).
  const overrideElapsedRef = useRef(0)
  const lastOverrideActivityRef = useRef<Activity | null>(activityOverride)

  useFrame((state, delta) => {
    if (!groupRef.current) return
    // Variant phase desynchronizes EVERY time-based oscillator of this
    // figure from the others in the room — clones stop moving in lockstep
    // without touching any rate table.
    const t = state.clock.elapsedTime + variant.phase

    if (activityOverride !== lastOverrideActivityRef.current) {
      lastOverrideActivityRef.current = activityOverride
      overrideElapsedRef.current = 0
    }

    // Framerate-independent exponential smoothing: k converges to the same
    // value per second regardless of frame timing.
    const transitioning = !activityOverride && store.character.transitionProgress < 1
    const blendK = 1 - Math.exp(-(transitioning ? ANIM.blendRateActive : ANIM.blendRateSettled) * delta)
    const glanceK = 1 - Math.exp(-4.5 * delta)

    const isWalking = !activityOverride && walker ? walker.tick(delta, groupRef.current) : false
    const currentActivity = activityOverride ?? store.getActivity()

    // ── Pose computation ─────────────────────────────────────────
    // Agent 1's visual-state contract: interpret (activity, station)
    // into a VisualState, then read that state's target pose. The
    // blend above is what makes state changes BLEND, never snap.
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
      visualState = getVisualState(currentActivity, activityOverride ? stationOverride : store.character.stationId)
      const elapsedInState = activityOverride
        ? overrideElapsedRef.current
        : store.character.activityElapsed
      targetPose = getVisualPose(visualState, t, elapsedInState)
      // Crew figures own a floor spot, not the chair: seated-baseline
      // poses convert to their standing equivalents.
      if (activityOverride) {
        overrideElapsedRef.current += delta
        targetPose = toStandingPose(targetPose)
      }
    }

    // Breathing — always layered on top, characterized per state
    // (calm at rest, quietly faster while running, shallow when strained).
    targetPose.bodyY += getBreathingOffset(t, visualState)
    // Variant resting bias — a whisper of posture difference between figures.
    if (!isWalking) targetPose.bodyLeanX += variant.leanBias

    // Blend the base pose, then the additive attention layer. Glances ride
    // ON TOP of the posture: they never rewrite it, they decorate it.
    currentPoseRef.current = lerpPose(currentPoseRef.current, targetPose, blendK)
    const pose = currentPoseRef.current

    const glanceTarget = isWalking ? NO_GLANCE : getGlanceMotion(visualState, t)
    // Smoothed in place — no per-frame object churn.
    glanceRef.current.yaw += (glanceTarget.yaw - glanceRef.current.yaw) * glanceK
    glanceRef.current.pitch += (glanceTarget.pitch - glanceRef.current.pitch) * glanceK
    const glance = glanceRef.current

    // ── Apply pose to skeleton ───────────────────────────────────
    if (headRef.current) {
      headRef.current.rotation.y = pose.headY + glance.yaw
      headRef.current.rotation.x = pose.headX + glance.pitch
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

    // Sit↔stand ramps the whole leg rig in over ~180ms instead of popping
    // (the rig grows out of the hips, which the pelvis block covers).
    if (legsRigRef.current) {
      const target = pose.legsVisible ? 1 : 0.001
      const s = THREE.MathUtils.lerp(legsRigRef.current.scale.y, target, 1 - Math.exp(-ANIM.legRampRate * delta))
      legsRigRef.current.scale.y = s
      legsRigRef.current.visible = s > 0.05
    }
    if (leftLegRef.current) leftLegRef.current.rotation.x = pose.leftLegX
    if (rightLegRef.current) rightLegRef.current.rotation.x = pose.rightLegX

    if (bodyRef.current) {
      bodyRef.current.position.y = pose.bodyY
      bodyRef.current.rotation.x = pose.bodyLeanX
      // Hover response — the figure leans a hair toward you (2% scale,
      // eased by the same boost that lifts the emissives). Tactile, not
      // cartoonish. Variant stature rides along.
      const s = (1 + hoverBoostRef.current * 0.02) * variant.stature
      bodyRef.current.scale.set(s, s, s)
    }

    // ── Emissive driver — visor, chest stripe, spark, back core ──
    // Per-state base from STATE_LIGHTS plus slow low-amplitude
    // modulation; every channel eases toward its target so light
    // transitions blend with the pose. Pointer hover lifts everything
    // by a third — noticeable, never flashy.
    hoverBoostRef.current += ((highlighted ? 1 : 0) - hoverBoostRef.current) * glanceK
    const hoverLift = 1 + hoverBoostRef.current * 0.3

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
        const env = Math.exp(-(activityOverride ? overrideElapsedRef.current : store.character.activityElapsed) / ANIM.successFlashDecay)
        intensityTarget = 0.85 + env
        colorTarget = '#54e88a'
        break
      }
      case 'error': {
        intensityTarget = 1.0 + Math.sin(t * 6) * 0.3
        // Peaks lean toward red, then relax back — restrained warning
        colorTarget = Math.sin(t * 6) > 0.55 ? '#ff6a3d' : spec.color
        break
      }
    }
    intensityTarget *= hoverLift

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
    // Chest spark — a single point of light at the core, quieter than the
    // stripe; it is what reads across the room when the camera is far.
    if (sparkMatRef.current) {
      sparkMatRef.current.emissive.lerp(tmpColor.set(colorTarget), 0.08)
      sparkMatRef.current.emissiveIntensity +=
        (intensityTarget * 0.85 - sparkMatRef.current.emissiveIntensity) * 0.12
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
        const elapsed = activityOverride ? overrideElapsedRef.current : store.character.activityElapsed
        coreIntensity = 0.7 + Math.exp(-elapsed / ANIM.successFlashDecay) * 1.1
      }
      coreMatRef.current.emissive.lerp(tmpColor.set(coreColor), 0.15)
      coreMatRef.current.emissiveIntensity +=
        (coreIntensity - coreMatRef.current.emissiveIntensity) * (visualState === 'error' ? 0.3 : 0.12)
    }

    // ── Root position: lerp Y for sit/stand, keep XZ from walker ─
    if (!isWalking) {
      const targetRootY = spawnPosition[1]
      groupRef.current.position.y = THREE.MathUtils.lerp(
        groupRef.current.position.y,
        targetRootY,
        0.08,
      )
    }
  })

  const geo = golemGeometries()
  const mat = golemMaterials()
  const hs = variant.headScale
  const stance = variant.stance

  return (
    <group
      ref={groupRef}
      position={spawnPosition}
      rotation-y={rotationY}
      onClick={handleClick}
      onPointerOver={handleOver}
      onPointerOut={handleOut}
    >
      {/* Speech bubble — DOM overlay, so it renders ONLY when this figure
          justifies one (hero always; crew while active/selected/hovered).
          Seventeen always-on overlays would dominate the frame budget. */}
      {showLabel && bubbleVisible && (
        <Html
          position={[0, 2.32, 0]}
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

      {/* Grounding shadow — travels with the walker so the figure never
          reads as floating mid-stride; sits just above the rug crest */}
      <ContactShadow scale={0.95} y={0.024} opacity={0.26} />

      {/* Body group — breathing + lean moves this, not the root.
          Silhouette: hip block → waist band → tapered torso → shoulder
          yoke breaks the pill shape into a designed figure; segmented
          limbs with wrist rings and grounded feet finish it.
          Geometry/materials are SHARED singletons (character-resources) —
          N figures cost N transforms, not N buffers. castShadow is kept
          only on the five large masses; limb shadows are invisible at
          room scale and each caster costs a shadow-pass draw per figure. */}
      <group ref={bodyRef}>
        {/* Pelvis / hip block */}
        <mesh position={[0, 0.62, 0]} geometry={geo.pelvis} material={mat.joint} castShadow />

        {/* Under-suit waist band — separates hips from torso so the
            midsection reads as constructed, not extruded */}
        <mesh position={[0, 0.83, 0]} geometry={geo.waist} material={mat.trim} />

        {/* Lower torso — narrower than the chest above it: the taper is
            what makes the silhouette read as anatomy */}
        <mesh position={[0, 1.04, 0]} geometry={geo.lowerTorso} material={mat.body} castShadow />

        {/* Chest — the broad mass of the figure */}
        <mesh position={[0, 1.28, 0]} geometry={geo.chest} material={mat.body} castShadow />

        {/* Shoulder yoke — widens the top line; the arm caps sit proud of it */}
        <mesh position={[0, 1.47, 0]} geometry={geo.yoke} material={mat.shell} castShadow />
        {([-1, 1] as const).map((side) => (
          <mesh key={`cap${side}`} position={[side * 0.41 * stance, 1.47, 0]} geometry={geo.shoulderCap} material={mat.shell} />
        ))}

        {/* Chest plate — lighter shell panel over the core */}
        <mesh position={[0, 1.3, 0.3]} geometry={geo.chestPlate} material={mat.shell} />

        {/* Chest status stripe — emissive tracks the visual state */}
        <mesh position={[0, 1.4, 0.35]} geometry={geo.stripe}>
          <meshStandardMaterial
            ref={stripeMatRef}
            color={COLORS.characterAccent}
            emissive={COLORS.characterAccent}
            emissiveIntensity={0.45}
            roughness={0.3}
            metalness={0}
          />
        </mesh>

        {/* Core spark — one bright point under the stripe */}
        <mesh position={[0, 1.24, 0.352]} rotation={[Math.PI / 2, 0, 0]} geometry={geo.spark}>
          <meshStandardMaterial
            ref={sparkMatRef}
            color={COLORS.primaryGlow}
            emissive={COLORS.primaryGlow}
            emissiveIntensity={0.7}
            roughness={0.2}
            metalness={0}
          />
        </mesh>

        {/* Back core module with status lamp — carries the state when
            the camera is behind the worker */}
        <mesh position={[0, 1.42, -0.31]} geometry={geo.backCore} material={mat.joint} />
        <mesh position={[0, 1.42, -0.345]} rotation={[0, Math.PI, 0]} geometry={geo.coreLamp}>
          <meshStandardMaterial
            ref={coreMatRef}
            color={COLORS.primaryGlow}
            emissive={COLORS.primaryGlow}
            emissiveIntensity={0.7}
            roughness={0.2}
            metalness={0}
          />
        </mesh>

        {/* Neck — tapered, dark under-suit so the head floats slightly */}
        <mesh position={[0, 1.67, 0]} geometry={geo.neck} material={mat.trim} />

        {/* Head group — rotates for look-around; glance layer adds on top.
            headScale is the strongest at-distance identity cue. */}
        <group ref={headRef} position={[0, 1.78, 0]} scale={[hs, hs, hs]}>
          {/* Skull — brushed silver, very slightly egg-shaped (taller than
              deep) so rim light shapes it from every orbit angle */}
          <mesh castShadow scale={[1, 1.05, 0.95]} geometry={geo.skull} material={mat.head} />
          {/* Brow ridge — a dark band just above the visor; gives the face
              an expression line without any cartoon features */}
          <mesh geometry={geo.brow} material={mat.browTrim} />
          {/* Visor — a curved sphere-segment hugging only the FRONT of the
              head (phi arc centered on +Z, a band at eye level). Radius is
              just proud of the skull so it never z-fights. Emissive
              color/intensity are driven per visual state via visorMatRef. */}
          <mesh geometry={geo.visor}>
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
          {/* Ear pods — small dark discs anchoring the head sides */}
          {([-1, 1] as const).map((side) => (
            <mesh key={`ear${side}`} position={[side * 0.255 * hs, 0.01, 0]} rotation={[0, 0, Math.PI / 2]} geometry={geo.earPod} material={mat.joint} />
          ))}
        </group>

        {/* Left arm — shoulder pivot; segmented upper/fore/hand with a
            baked elbow bend so relaxed arms read natural, not ramrod */}
        <group ref={leftArmRef} position={[-0.42 * stance, 1.45, 0]}>
          <mesh geometry={geo.armShoulder} material={mat.shell} />
          <mesh position={[0, -0.18, 0]} geometry={geo.upperArm} material={mat.limb} />
          <mesh position={[0, -0.32, 0.008]} geometry={geo.elbow} material={mat.joint} />
          <mesh position={[0, -0.46, 0.028]} geometry={geo.foreArm} material={mat.limb} />
          <mesh position={[0, -0.58, 0.032]} geometry={geo.wristRing} material={mat.trim} />
          <mesh position={[0, -0.65, 0.035]} geometry={geo.hand} material={mat.joint} />
        </group>

        {/* Right arm — mirror of the left */}
        <group ref={rightArmRef} position={[0.42 * stance, 1.45, 0]}>
          <mesh geometry={geo.armShoulder} material={mat.shell} />
          <mesh position={[0, -0.18, 0]} geometry={geo.upperArm} material={mat.limb} />
          <mesh position={[0, -0.32, 0.008]} geometry={geo.elbow} material={mat.joint} />
          <mesh position={[0, -0.46, 0.028]} geometry={geo.foreArm} material={mat.limb} />
          <mesh position={[0, -0.58, 0.032]} geometry={geo.wristRing} material={mat.trim} />
          <mesh position={[0, -0.65, 0.035]} geometry={geo.hand} material={mat.joint} />
        </group>

        {/* Leg rig — scales in/out of the hips on sit↔stand instead of
            popping; individual legs swing from their own pivots. Starts
            collapsed because the spawn activity (idle) is seated. */}
        <group ref={legsRigRef} scale={[1, 0.001, 1]}>
          {([-1, 1] as const).map((side) => (
            <group
              key={`leg${side}`}
              ref={side === -1 ? leftLegRef : rightLegRef}
              position={[side * 0.18 * stance, 0.65, 0]}
            >
              <mesh position={[0, -0.19, 0]} geometry={geo.thigh} material={mat.limb} />
              <mesh position={[0, -0.33, 0]} geometry={geo.knee} material={mat.joint} />
              <mesh position={[0, -0.46, 0]} geometry={geo.shin} material={mat.limb} />
              {/* Foot plate — grounds the stance, toes forward */}
              <mesh position={[0, -0.6, 0.05]} geometry={geo.foot} material={mat.joint} />
            </group>
          ))}
        </group>
      </group>
    </group>
  )
}

// ── Speech Bubble ──────────────────────────────────────────────────

function SpeechBubble({ text, activity }: { text: string; activity: Activity }) {
  const isError = activity === 'error'
  const isWorking =
    activity === 'typing' || activity === 'thinking' || activity === 'inspecting'

  const colorClass = isError ? 'text-warning' : isWorking ? 'text-[#bcd8ff]/90' : 'text-foreground/80'
  const borderColor = isError
    ? 'rgba(255,106,61,0.45)'
    : isWorking
      ? 'rgba(74,158,255,0.3)'
      : 'rgba(58,158,96,0.32)'

  return (
    <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <div
        key={text}
        style={{
          background: 'rgba(9,12,14,0.88)',
          border: `1px solid ${borderColor}`,
          borderRadius: '8px',
          padding: '3px 10px',
          fontFamily: 'var(--font-ibm-plex-mono, monospace)',
          fontSize: '11px',
          lineHeight: 1.5,
          maxWidth: '260px',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          backdropFilter: 'blur(6px)',
          userSelect: 'none',
          animation: 'roomBubbleIn 0.35s ease',
        }}
        className={colorClass}
      >
        {text}
      </div>
      {/* Tail — small, quiet */}
      <div
        style={{
          width: 0,
          height: 0,
          borderLeft: '4px solid transparent',
          borderRight: '4px solid transparent',
          borderTop: `5px solid ${borderColor}`,
          marginTop: '-1px',
        }}
      />
      <style>{`@keyframes roomBubbleIn { from { opacity: 0; transform: translateY(3px); } to { opacity: 1; transform: translateY(0); } }`}</style>
    </div>
  )
}
