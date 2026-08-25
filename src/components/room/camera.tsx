'use client'

import { useEffect, useRef, useMemo, useCallback, useImperativeHandle, forwardRef, type ComponentRef } from 'react'
import { useThree, useFrame } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import * as THREE from 'three'

type OrbitControlsImpl = ComponentRef<typeof OrbitControls>
import { CAMERA_DEFAULTS } from './constants'
import type { FocusTarget } from './types'

export interface CameraHandle {
  reset: () => void
  focusOn: (target: FocusTarget) => void
  followTarget: (target: THREE.Vector3 | null) => void
}

interface CameraRigProps {
  initialPosition: THREE.Vector3Tuple
  target: THREE.Vector3Tuple
}

/**
 * Camera rig with OrbitControls and imperative focus/reset.
 *
 * Pass-4 behavior:
 *   - Glides are exponential in DELTA TIME (identical feel at any frame
 *     rate) with a distance-aware rate: brisk when far, a slow settle
 *     as it arrives — no snap, no overshoot.
 *   - The user always wins: a pointer-down or scroll on the canvas
 *     cancels an active glide instantly instead of fighting the drag.
 *   - Idle sway no longer ACCUMULATES into the camera position (the old
 *     version drifted the orbit pose and then dragged it back toward
 *     the default, which read as swimming in tar). Instead the look-at
 *     target breathes around its base value — recomputed fresh every
 *     frame, so nothing accumulates and exploration stays intentional.
 */
export const CameraRig = forwardRef<CameraHandle, CameraRigProps>(
  function CameraRig({ target }, ref) {
    const controlsRef = useRef<OrbitControlsImpl>(null)
    const { camera, gl } = useThree()

    // Glide state — position + look-at the camera eases toward.
    const glideRef = useRef<{
      active: boolean
      position: THREE.Vector3
      lookAt: THREE.Vector3
    } | null>(null)

    // Follow target — when set, camera gently tracks this position.
    const followRef = useRef<THREE.Vector3 | null>(null)

    // Base look-at (default framing); the breathing offset layers on top.
    const baseTarget = useMemo(() => new THREE.Vector3(...CAMERA_DEFAULTS.target), [])
    // Scratch vectors — hoisted so the frame loop allocates nothing.
    const tmpTarget = useMemo(() => new THREE.Vector3(), [])
    const glidePos = useMemo(() => new THREE.Vector3(), [])
    const glideLook = useMemo(() => new THREE.Vector3(), [])

    const cancelGlide = useCallback(() => {
      if (glideRef.current?.active) glideRef.current.active = false
    }, [])

    // User interrupt: grabbing or scrolling the canvas takes control back
    // immediately. Pointerup still lands in OrbitControls; we only stop
    // OUR animation so both never pull in opposite directions.
    useEffect(() => {
      const el = gl.domElement
      const opts = { passive: true } as const
      el.addEventListener('pointerdown', cancelGlide, opts)
      el.addEventListener('wheel', cancelGlide, opts)
      return () => {
        el.removeEventListener('pointerdown', cancelGlide)
        el.removeEventListener('wheel', cancelGlide)
      }
    }, [gl, cancelGlide])

    const reset = useCallback(() => {
      followRef.current = null
      glideRef.current = {
        active: true,
        position: new THREE.Vector3(...CAMERA_DEFAULTS.position),
        lookAt: new THREE.Vector3(...CAMERA_DEFAULTS.target),
      }
    }, [])

    const focusOn = useCallback((focusTarget: FocusTarget) => {
      const targetPos = new THREE.Vector3(...focusTarget.position)
      // Offset TOWARD the room center, not into a fixed quadrant. A fixed
      // (+x,+z) bias parks the camera outside the room whenever an object
      // sits on the right wall (ops bench, forge racks) — the glide ends
      // staring at wall backing. Center-directed offsets keep every focus
      // inside four walls while preserving the elevated ¾ view.
      const dir = tmpTarget.set(0, 0, CAMERA_DEFAULTS.roomCenterZ).sub(targetPos)
      dir.y = 0
      if (dir.lengthSq() < 0.04) dir.set(0.7, 0, 0.7)
      dir.normalize()
      const camPos = targetPos.clone().addScaledVector(dir, focusTarget.distance * 0.82)
      camPos.y = targetPos.y + focusTarget.distance * 0.42

      glideRef.current = {
        active: true,
        position: camPos,
        lookAt: targetPos,
      }
    }, [tmpTarget])

    const followTarget = useCallback((t: THREE.Vector3 | null) => {
      followRef.current = t
    }, [])

    useImperativeHandle(ref, () => ({ reset, focusOn, followTarget }), [reset, focusOn, followTarget])

    useFrame((state, delta) => {
      const t = state.clock.elapsedTime
      const dt = Math.min(delta, 0.1) // tab-back spikes shouldn't teleport the rig
      const controls = controlsRef.current

      // ── Glide toward focus/reset ─────────────────────────────────
      // Exponential approach in delta time: k is framerate-independent,
      // and the rate itself eases out with remaining distance so the
      // arrival reads as a settle rather than a hard stop.
      const glide = glideRef.current
      if (glide?.active) {
        glidePos.copy(glide.position)
        glideLook.copy(glide.lookAt)
        const dist = camera.position.distanceTo(glidePos)
        const rate = CAMERA_DEFAULTS.glideRate * Math.min(1, 0.35 + dist * 0.22)
        const k = 1 - Math.exp(-rate * dt)
        camera.position.lerp(glidePos, k)
        if (controls) {
          controls.target.lerp(glideLook, k)
          controls.update()
        }
        if (dist < CAMERA_DEFAULTS.glideEpsilon) glide.active = false
        return
      }

      // ── Follow target — gentle tracking ──────────────────────────
      if (followRef.current && controls) {
        tmpTarget.copy(followRef.current)
        tmpTarget.y += 1.5
        controls.target.lerp(tmpTarget, 1 - Math.exp(-CAMERA_DEFAULTS.followRate * dt))
        controls.update()
        return
      }

      // ── Breathing look-at — life without drift ───────────────────
      // Recomputed fresh each frame from the clock around the DEFAULT
      // framing; adds a whisper of parallax while at home, disappears
      // entirely once the user has orbited somewhere deliberate.
      if (controls && camera.position.distanceTo(tmpTarget.set(...CAMERA_DEFAULTS.position)) < 2.5) {
        tmpTarget.copy(baseTarget)
        tmpTarget.x += Math.sin(t * CAMERA_DEFAULTS.swaySpeed) * CAMERA_DEFAULTS.swayAmplitude
        tmpTarget.y += Math.cos(t * CAMERA_DEFAULTS.swaySpeed * 0.7) * CAMERA_DEFAULTS.swayAmplitude * 0.5
        controls.target.lerp(tmpTarget, 1 - Math.exp(-1.2 * dt))
        controls.update()
      }
    })

    return (
      <OrbitControls
        ref={controlsRef}
        target={target}
        enableDamping
        dampingFactor={0.08}
        minDistance={CAMERA_DEFAULTS.minDistance}
        maxDistance={CAMERA_DEFAULTS.maxDistance}
        minPolarAngle={CAMERA_DEFAULTS.minPolarAngle}
        maxPolarAngle={CAMERA_DEFAULTS.maxPolarAngle}
        enablePan={false}
        makeDefault
      />
    )
  },
)
