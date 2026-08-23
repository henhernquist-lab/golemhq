'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import { COLORS, VISOR_COLORS } from './constants'
import { getBreathingOffset, getActivityPose, lerpPose, NEUTRAL_POSE, type ActivityPose } from './animations'
import { useWalkingController, getWalkingAnimation } from './walking-controller'
import type { RoomStore } from './room-state'
import { useActivitySnapshot } from './room-state'
import type { Position, Activity } from './types'
import type { WorkerState } from './workers'

// ───────────────────────────────────────────────────────────────────
// CharacterController — one Golem worker, driven entirely by external
// systems (ActivityManager + WalkingController + RoomState).
//
// Ported for the Golem HQ relocation. Now multi-instance: each worker
// carries its own workerId and reads/writes its own slot in the shared
// RoomState, so N real agents render as N characters with no shared
// mutable state (Room Phase 4). The activity vocabulary is the REAL
// one — idle | working | validating | error — not the old Enry surface
// vocabulary (drive.editing, cruise.scanning, …). The speech bubble and
// click HUD pull real context from WorkerState: real detail lines, real
// failure text, real event timestamps. No generic "Error", no filler.
// ───────────────────────────────────────────────────────────────────

interface CharacterControllerProps {
  store: RoomStore
  workerId: string
  /** Real per-worker state from /api/golem-hq (no fabricated fields). */
  worker: WorkerState
  spawnPosition?: Position
  /** Fired when this character is clicked (opens the worker mini-HUD). */
  onCharacterClick?: () => void
}

export function CharacterController({
  store,
  workerId,
  worker,
  spawnPosition = [0, 0, -0.2],
  onCharacterClick,
}: CharacterControllerProps) {
  const groupRef = useRef<THREE.Group>(null)
  const headRef = useRef<THREE.Group>(null)
  const leftArmRef = useRef<THREE.Group>(null)
  const rightArmRef = useRef<THREE.Group>(null)
  const leftLegRef = useRef<THREE.Group>(null)
  const rightLegRef = useRef<THREE.Group>(null)
  const bodyRef = useRef<THREE.Group>(null)

  // Each worker owns its own walker so movement stays isolated per
  // character instance (Room Phase 4 — many workers, no shared state).
  const walker = useWalkingController()
  // Guards against re-issuing a walk that's already in progress.
  const walkDestRef = useRef<Position | null>(null)

  const currentPoseRef = useRef<ActivityPose>({ ...NEUTRAL_POSE })
  const visorMatRef = useRef<THREE.MeshStandardMaterial>(null)
  const visorTmpColor = useMemo(() => new THREE.Color(), [])

  store.ensure(workerId)
  const { activity, label } = useActivitySnapshot(store, workerId)
  const showLabel = activity !== 'walking'

  // ── Speech-bubble fragments — real state only, no filler ────────
  // `activity` is the Room's animation activity: 'error' (failed),
  // 'inspecting' (validating), 'typing' (working), else idle.
  const fragments = useMemo(() => {
    if (activity === 'error') {
      const f = [label || 'Stuck']
      // Real failure reason from the worker's detail (the actual
      // mission_events failure text), never a fabricated string.
      if (worker.detail) f.push(worker.detail)
      return f
    }
    if (activity === 'inspecting') {
      return [label || 'Validating…', worker.detail ?? 'validators running']
    }
    const f: string[] = [label || 'Idle']
    if (worker.detail && activity === 'typing') f.push(worker.detail)
    if (worker.layer === 1) f.push('orchestrator')
    return f
  }, [label, worker, activity])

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

  useFrame((state, delta) => {
    if (!groupRef.current) return
    const t = state.clock.elapsedTime

    const s = store.workers[workerId]
    // The ActivityManager signals a walk via startWalk (isWalking + a
    // walkDestination). Issue it to this worker's own walker exactly once,
    // then let the walker perform the movement and call finishWalk.
    if (s?.isWalking && s.walkDestination && walkDestRef.current === null) {
      walkDestRef.current = s.walkDestination
      walker.walkTo(s.walkDestination, () => {
        store.finishWalk(workerId)
        walkDestRef.current = null
      })
    } else if (!s?.isWalking) {
      walkDestRef.current = null
    }

    const isWalking = walker.tick(delta, groupRef.current)
    const currentActivity = store.getActivity(workerId)

    let targetPose: ActivityPose
    if (isWalking || currentActivity === 'walking') {
      const walkAnim = getWalkingAnimation(t)
      targetPose = {
        headY: Math.sin(t * 0.5) * 0.05,
        headX: 0,
        leftArmX: walkAnim.leftArmRotation,
        rightArmX: walkAnim.rightArmRotation,
        leftArmZ: 0,
        rightArmZ: 0,
        bodyY: walkAnim.bodyBob,
        legsVisible: true,
        leftLegX: walkAnim.leftLegRotation,
        rightLegX: walkAnim.rightLegRotation,
        bodyLeanX: 0.03,
      }
    } else {
      targetPose = getActivityPose(currentActivity, t)
    }

    const breathing = getBreathingOffset(t)
    targetPose.bodyY += breathing

    const transitionSpeed =
      store.workers[workerId]?.transitionProgress < 1
        ? 0.08 + (store.workers[workerId]?.transitionProgress ?? 1) * 0.04
        : 0.06
    currentPoseRef.current = lerpPose(currentPoseRef.current, targetPose, transitionSpeed)
    const pose = currentPoseRef.current

    if (headRef.current) {
      headRef.current.rotation.y = pose.headY
      headRef.current.rotation.x = pose.headX
    }
    if (leftArmRef.current) {
      leftArmRef.current.rotation.x = pose.leftArmX
      leftArmRef.current.rotation.z = pose.leftArmZ
    }
    if (rightArmRef.current) {
      rightArmRef.current.rotation.x = pose.rightArmX
      rightArmRef.current.rotation.z = pose.rightArmZ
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

    // ── Visor emissive — green idle, blue-white working/validating,
    //    amber/red error. The REAL activity vocabulary drives this. ──
    if (visorMatRef.current) {
      const targetColor = VISOR_COLORS[currentActivity] ?? VISOR_COLORS.idle
      visorMatRef.current.emissive.lerp(visorTmpColor.set(targetColor), 0.08)
      if (currentActivity === 'error') {
        const pulse = Math.sin(t * 6)
        visorMatRef.current.emissiveIntensity = 0.9 + pulse * 0.5
        if (pulse > 0.6) {
          visorMatRef.current.emissive.lerp(visorTmpColor.set('#ff4a3d'), 0.35)
        }
      } else {
        visorMatRef.current.emissiveIntensity +=
          (0.7 - visorMatRef.current.emissiveIntensity) * 0.08
      }
    }

    if (!isWalking) {
      const targetRootY = spawnPosition[1]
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

      <group ref={bodyRef}>
        <mesh position={[0, 1.1, 0]} castShadow>
          <capsuleGeometry args={[0.35, 0.6, 8, 16]} />
          <meshStandardMaterial
            color={worker.layer === 1 ? '#6f5a3f' : COLORS.characterBody}
            roughness={0.7}
            metalness={0.05}
            transparent={!worker.enabled}
            opacity={worker.enabled ? 1 : 0.4}
          />
        </mesh>

        <mesh position={[0, 1.2, 0.34]}>
          <boxGeometry args={[0.5, 0.04, 0.02]} />
          <meshStandardMaterial
            color={COLORS.characterAccent}
            emissive={COLORS.characterAccent}
            emissiveIntensity={0.9}
            roughness={0.4}
          />
        </mesh>

        <group ref={headRef} position={[0, 1.75, 0]}>
          <mesh castShadow>
            <sphereGeometry args={[0.28, 24, 24]} />
            <meshStandardMaterial color={COLORS.characterHead} roughness={0.6} metalness={0.1} />
          </mesh>
          <mesh>
            <sphereGeometry args={[0.29, 24, 16, Math.PI / 4, Math.PI / 2, 1.12, 0.52]} />
            <meshStandardMaterial
              ref={visorMatRef}
              color={COLORS.monitorScreen}
              emissive={COLORS.primary}
              emissiveIntensity={0.7}
              roughness={0.2}
              side={THREE.DoubleSide}
            />
          </mesh>
        </group>

        <group ref={leftArmRef} position={[-0.42, 1.35, 0]}>
          <mesh position={[0, -0.3, 0]} castShadow>
            <capsuleGeometry args={[0.09, 0.5, 6, 12]} />
            <meshStandardMaterial color={COLORS.characterLimb} roughness={0.7} metalness={0.05} />
          </mesh>
          <mesh position={[0, -0.62, 0]} castShadow>
            <sphereGeometry args={[0.1, 12, 12]} />
            <meshStandardMaterial color={COLORS.characterJoint} roughness={0.55} metalness={0.15} />
          </mesh>
        </group>

        <group ref={rightArmRef} position={[0.42, 1.35, 0]}>
          <mesh position={[0, -0.3, 0]} castShadow>
            <capsuleGeometry args={[0.09, 0.5, 6, 12]} />
            <meshStandardMaterial color={COLORS.characterLimb} roughness={0.7} metalness={0.05} />
          </mesh>
          <mesh position={[0, -0.62, 0]} castShadow>
            <sphereGeometry args={[0.1, 12, 12]} />
            <meshStandardMaterial color={COLORS.characterJoint} roughness={0.55} metalness={0.15} />
          </mesh>
        </group>

        <group ref={leftLegRef} position={[-0.18, 0.65, 0]}>
          <mesh position={[0, -0.32, 0]} castShadow>
            <capsuleGeometry args={[0.12, 0.55, 6, 12]} />
            <meshStandardMaterial color={COLORS.characterLimb} roughness={0.7} metalness={0.05} />
          </mesh>
        </group>

        <group ref={rightLegRef} position={[0.18, 0.65, 0]}>
          <mesh position={[0, -0.32, 0]} castShadow>
            <capsuleGeometry args={[0.12, 0.55, 6, 12]} />
            <meshStandardMaterial color={COLORS.characterLimb} roughness={0.7} metalness={0.05} />
          </mesh>
        </group>
      </group>
    </group>
  )
}

// ── Speech Bubble ──────────────────────────────────────────────────

function SpeechBubble({ text, activity }: { text: string; activity: Activity }) {
  // `activity` is the Room's animation activity. 'error' = failed (amber),
  // 'inspecting' = validating (amber-blue), 'typing' = working (blue).
  const colorClass =
    activity === 'error'
      ? 'text-warning'
      : activity === 'inspecting'
        ? 'text-amber-300/80'
        : activity === 'typing'
          ? 'text-blue-200/85'
          : 'text-foreground/85'

  const borderColor = activity === 'error'
    ? 'rgba(255,154,61,0.55)'
    : activity === 'inspecting'
      ? 'rgba(255,200,90,0.45)'
      : 'rgba(58,158,96,0.4)'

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
