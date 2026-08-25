'use client'

import { useMemo } from 'react'
import * as THREE from 'three'

// ───────────────────────────────────────────────────────────────────
// ContactShadow — soft radial darkening under an object.
//
// Real shadow maps ground large shapes but go soft and patchy exactly
// where an object MEETS the floor, so furniture can read as floating.
// One shared radial-gradient texture, N cheap planes. Purely visual —
// no state, no per-frame work, one texture for the whole scene.
// ───────────────────────────────────────────────────────────────────

let sharedTexture: THREE.Texture | null = null

/** Lazy singleton: 128px radial gradient, opaque center fading to clear. */
function getShadowTexture(): THREE.Texture {
  if (sharedTexture) return sharedTexture
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.05, size / 2, size / 2, size / 2)
  grad.addColorStop(0, 'rgba(0,0,0,0.62)')
  grad.addColorStop(0.55, 'rgba(0,0,0,0.28)')
  grad.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, size, size)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  sharedTexture = tex
  return tex
}

export interface ContactShadowProps {
  /** World-space diameter of the soft disc. */
  scale: number
  /** Height above the floor — above the rug crest (≈0.022) for objects standing on the rug. */
  y?: number
  /** Peak opacity at the center. */
  opacity?: number
}

export function ContactShadow({ scale, y = 0.0065, opacity = 0.3 }: ContactShadowProps) {
  const tex = useMemo(() => getShadowTexture(), [])
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, y, 0]} renderOrder={1}>
      <planeGeometry args={[scale, scale]} />
      <meshBasicMaterial
        map={tex}
        transparent
        opacity={opacity}
        depthWrite={false}
        toneMapped={false}
      />
    </mesh>
  )
}
