import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import type { PointLight, DirectionalLight, SpotLight } from 'three'
import { COLORS, ANIM } from './constants'
import type { RoomDefinition } from './types'

interface LightingProps {
  room: RoomDefinition
}

/**
 * Lighting — a layered rig, not a brightness dial (visual pass 2).
 *
 * Every layer has a job; pools are DISTINCT so the room has depth.
 * The layers, in draw order of importance:
 *
 *   L0 ambient fill      hemisphere + low ambient — safety net only,
 *                        never the thing that makes the room readable
 *   L1 environment key   warm directional standing in for ceiling bounce,
 *                        whole-room shadow grounding (2048 map)
 *   L2 workstation key   THE hero pool: warm pendant spot over the main
 *                        desk (1024 map) — the brightest single pool
 *   L3 monitor emissive  cool blue spill from the command array
 *   L4 Golem accent      restrained green around the worker + under-desk
 *                        LED wash paired with furniture.tsx's emissive strip
 *   L5 station lights    forge (teal), ops bench (cool white), mission board
 *                        (neutral wash), break corner (warm amber)
 *   L6 rim/environment   cool directional edge light from the quadrant
 *                        opposite the default camera + window daylight spill
 *   L7 circulation fill  one broad soft overhead point so mid-floor is not
 *                        dead; visually sourced by the ceiling downlight discs
 *
 * Point/spot intensities are physical units (three r155+ candela with
 * distance² decay). Shadow budget: exactly TWO casters (L1 2048², L2 1024²)
 * — everything else is shadow-free by design. Total dynamic lights: 14
 * (+ the desk lamp's local point in furniture.tsx), all points/spots
 * distance-limited. Don't add casual lights; re-balance instead.
 */
export function Lighting({ room }: LightingProps) {
  const accentRef = useRef<PointLight>(null)
  const monitorRef = useRef<PointLight>(null)
  const keyRef = useRef<DirectionalLight>(null)
  const heroRef = useRef<SpotLight>(null)

  // Hero spot target — desk surface under the monitor array
  const heroTarget = useMemo(() => {
    const obj = new THREE.Object3D()
    obj.position.set(-1.4, 1.0, -3.3)
    return obj
  }, [])

  useFrame((state) => {
    const t = state.clock.elapsedTime
    // Accent breathes slowly — alive, not strobing
    if (accentRef.current) {
      accentRef.current.intensity = 16 + Math.sin(t * 0.5) * 2
    }
    // Monitor glow pulses with the screens' own cycle
    if (monitorRef.current) {
      monitorRef.current.intensity = 10 + Math.sin(t * ANIM.monitorPulseSpeed) * 1.8
    }
    // Very subtle key drift — time-of-day suggestion
    if (keyRef.current) {
      keyRef.current.position.x = 6 + Math.sin(t * 0.02) * 0.5
    }
    // Hero pool flickers a hair — filament realism, ±3%
    if (heroRef.current) {
      heroRef.current.intensity = 85 + Math.sin(t * 7.3) * 1.2 + Math.sin(t * 1.1) * 1.8
    }
  })

  return (
    <>
      {/* ── L0 · ambient fill ─────────────────────────────────── */}
      {/* Hemisphere — sky/ground bounce so vertical surfaces never go black */}
      <hemisphereLight args={['#b0c2d1', '#2e3833']} intensity={0.55} />
      {/* Ambient base — deliberately LOW: pools carry the room now */}
      <ambientLight intensity={room.ambientIntensity} color={COLORS.ambientColor} />

      {/* ── L1 · environment key (whole-room shadow grounding) ── */}
      <directionalLight
        ref={keyRef}
        position={[6, 10, 4]}
        intensity={1.45}
        color={COLORS.directionalColor}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-far={30}
        shadow-camera-left={-9}
        shadow-camera-right={9}
        shadow-camera-top={9}
        shadow-camera-bottom={-7}
        shadow-bias={-0.0002}
        shadow-normalBias={0.02}
      />

      {/* ── L2 · workstation key — the hero pool ──────────────── */}
      {/* Pendant spot directly above the desk front (fixture geometry in
          furniture.tsx hangs from the ceiling at this exact XZ) */}
      <primitive object={heroTarget} />
      <spotLight
        ref={heroRef}
        position={[-1.4, 3.42, -2.9]}
        target={heroTarget}
        angle={0.62}
        penumbra={0.65}
        intensity={85}
        distance={9}
        color="#ffdcae"
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-near={0.5}
        shadow-camera-far={9}
        shadow-bias={-0.0003}
        shadow-normalBias={0.02}
      />

      {/* ── L3 · monitor emissive spill ────────────────────────── */}
      <pointLight
        ref={monitorRef}
        position={[-1.4, 1.95, -3.35]}
        intensity={10}
        distance={5.5}
        color={COLORS.monitorLightColor}
      />

      {/* ── L4 · Golem accent ──────────────────────────────────── */}
      {/* Green over the worker zone — the brand reads as an ACCENT layer.
          Pass 4: distance pulled in (9 → 6.5) so the tint stays a pool
          around the workstation instead of washing the whole mid-floor
          green; the breathing amplitude is unchanged. */}
      <pointLight
        ref={accentRef}
        position={[-1.2, 2.6, -1.0]}
        intensity={16}
        distance={6.5}
        color={COLORS.accentLightColor}
      />
      {/* Under-desk LED wash — paired with the emissive strip on the desk
          underside, so the green floor pool visibly comes FROM something */}
      <pointLight
        position={[-1.4, 0.45, -2.5]}
        intensity={6}
        distance={4}
        color={COLORS.accentLightColor}
      />

      {/* ── L5 · secondary station lights ──────────────────────── */}
      {/* Forge zone — teal-green pool over the racks */}
      <pointLight
        position={[4.9, 2.5, -2.9]}
        intensity={8}
        distance={6}
        color={COLORS.accentLightColor}
      />
      {/* Ops bench — cooler white, clearly NOT the hero pool's warmth */}
      <pointLight
        position={[4.7, 2.25, 0.6]}
        intensity={6}
        distance={5}
        color="#dceaf5"
      />
      {/* Mission board wash — neutral so kanban items stay legible */}
      <pointLight
        position={[-4.9, 3.3, -0.6]}
        intensity={6}
        distance={5}
        color="#e6edf2"
      />
      {/* Break corner — warm amber, pairs with the downlight disc above */}
      <pointLight
        position={[-4.3, 3.6, 3.4]}
        intensity={5}
        distance={4.5}
        color="#ffd2a0"
      />

      {/* ── L6 · rim / environment ─────────────────────────────── */}
      {/* Cool rim from the quadrant opposite the default camera — edges
          subjects against their backdrop instead of melting into walls */}
      <directionalLight
        position={[-7, 6, 6]}
        intensity={0.5}
        color="#7fa3c8"
      />
      {/* Window daylight spill onto the ops zone */}
      <pointLight
        position={[5.3, 2.5, 0.6]}
        intensity={7}
        distance={8}
        color={ANIM.windowLightColor}
      />

      {/* ── L7 · circulation fill ──────────────────────────────── */}
      {/* One broad soft overhead point — sourced visually by the two
          downlight discs in furniture.tsx. Keeps mid-floor from dying
          without flattening the pools. */}
      <pointLight
        position={[0.6, 4.15, 0.9]}
        intensity={7}
        distance={11}
        color="#cfd8de"
      />
    </>
  )
}
