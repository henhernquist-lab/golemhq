'use client'

import { useRef, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { AdditiveBlending, DoubleSide } from 'three'
import { ANIM, COLORS, ROOM_DIMS } from './constants'

// ───────────────────────────────────────────────────────────────────
// EnvironmentLife — subtle environmental effects.
//
// Pass 2 rules: restrained and NEUTRAL. Dust motes are pale gray-slate,
// not green sparkles; the window casts one faint light shaft so the
// daylight reads as a beam instead of a glowing sticker. No post effects,
// no volumetrics — two cheap draws total.
//
// Monitor flicker, keyboard LED pulse, desk lamp glow, and window
// light drift are handled in furniture.tsx (on the objects themselves).
// ───────────────────────────────────────────────────────────────────

/** Dust particles — tiny floating motes that drift slowly. */
export function DustParticles() {
  const meshRef = useRef<THREE.InstancedMesh>(null)
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const particles = useMemo(() => {
    const count = ANIM.dustParticleCount
    return Array.from({ length: count }, () => ({
      x: (Math.random() - 0.5) * ROOM_DIMS.width * 0.8,
      y: Math.random() * ANIM.dustMaxHeight,
      z: (Math.random() - 0.5) * ROOM_DIMS.depth * 0.8,
      phase: Math.random() * Math.PI * 2,
      driftX: (Math.random() - 0.5) * ANIM.dustDriftAmplitude,
      driftZ: (Math.random() - 0.5) * ANIM.dustDriftAmplitude,
      // Per-mote size variance keeps the field organic instead of stamped
      size: ANIM.dustSizeMin + Math.random() * (ANIM.dustSizeMax - ANIM.dustSizeMin),
    }))
  }, [])

  useFrame((state) => {
    if (!meshRef.current) return
    const t = state.clock.elapsedTime

    particles.forEach((p, i) => {
      // Drift in a slow figure-8 pattern
      const drift = t * ANIM.dustDriftSpeed
      const x = p.x + Math.sin(drift + p.phase) * p.driftX
      const z = p.z + Math.cos(drift * 0.7 + p.phase) * p.driftZ
      // Slow vertical bob — stays within room bounds
      const y = p.y + Math.sin(t * 0.2 + p.phase) * 0.3

      dummy.position.set(x, y, z)
      dummy.scale.setScalar(p.size)
      dummy.updateMatrix()
      if (meshRef.current) meshRef.current.setMatrixAt(i, dummy.matrix)
    })
    meshRef.current.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, ANIM.dustParticleCount]}
    >
      <sphereGeometry args={[1, 4, 4]} />
      <meshStandardMaterial
        color={COLORS.dustColor}
        emissive={COLORS.dustColor}
        emissiveIntensity={0.12}
        transparent
        opacity={0.22}
        roughness={1}
        metalness={0}
      />
    </instancedMesh>
  )
}

/**
 * WindowShaft — one faint additive quad leaning from the window into the
 * room. A uv-gradient shader fades it along the beam and softens the
 * edges; peak opacity is deliberately tiny (ANIM.shaftPeakOpacity).
 * This is a painted god-ray, not a volumetric — one draw call.
 */
function WindowShaft() {
  const matRef = useRef<THREE.ShaderMaterial>(null)
  const uniforms = useMemo(
    () => ({
      uColor: { value: new THREE.Color(COLORS.shaftColor) },
      uOpacity: { value: ANIM.shaftPeakOpacity },
    }),
    [],
  )

  // The pane dims ~±5% as clouds pass (relative amplitude of furniture.tsx's
  // window drift); the beam follows the same cycle so daylight stays coherent.
  useFrame((state) => {
    if (!matRef.current) return
    matRef.current.uniforms.uOpacity.value =
      ANIM.shaftPeakOpacity * (1 + Math.sin(state.clock.elapsedTime * 0.1) * 0.05)
  })

  return (
    // Group turns the quad to face the room interior (local +z -> world -x);
    // the mesh then leans its long axis down toward the floor, top edge
    // anchored just inside the window face.
    <group position={[6.34, 2.62, 0.6]} rotation={[0, -Math.PI / 2, 0]}>
      <mesh position={[0, -1.95, 0]} rotation={[-0.36, 0, 0]}>
        <planeGeometry args={[2.3, 4.2]} />
        <shaderMaterial
          ref={matRef}
          uniforms={uniforms}
          vertexShader={/* glsl */ `
            varying vec2 vUv;
            void main() {
              vUv = uv;
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
          `}
          fragmentShader={/* glsl */ `
            uniform vec3 uColor;
            uniform float uOpacity;
            varying vec2 vUv;
            void main() {
              float along = pow(vUv.y, 1.7);
              float edge = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
              gl_FragColor = vec4(uColor, uOpacity * along * edge);
            }
          `}
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
          side={DoubleSide}
        />
      </mesh>
    </group>
  )
}

/** EnvironmentLife — assembles all ambient environment effects. */
export function EnvironmentLife() {
  return (
    <group>
      <DustParticles />
      <WindowShaft />
    </group>
  )
}
