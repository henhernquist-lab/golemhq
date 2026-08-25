// thought-monitor-screen — the command array's center display, running
// REAL agent output. When a builder/validator/orchestrator is live, the
// wall's main screen switches from the ambient screensaver to that
// agent's actual thought stream; when nothing runs it renders NOTHING,
// so Agent 4's PulsingScreen shows through and idle rooms stay quiet.
//
// Placement mirrors MonitorArray's geometry (furniture.tsx) via the same
// LAYOUT constants — this file never edits furniture, it reads its math:
// screen center cy = stand(1.08) + neck(0.15) + half-height(0.675), the
// overlay plane sits just proud of PulsingScreen (z 0.045) AND its child
// content (≤ z 0.051) so real content covers fake content with no
// z-fighting.

'use client'

import { useEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { LAYOUT } from './constants'
import { useThoughtStream } from './use-thought-stream'
import { paintThoughtFrame } from './thought-canvas'

/** Matches MonitorBody/MonitorArray: stand + neck + half of 1.35 panel. */
const SCREEN_CY = 1.08 + 0.15 + 0.675
/** Just in front of PulsingScreen (z=0.045) and its content (z≈0.051). */
const OVERLAY_Z = 0.058
/** Slightly inset from the 2.15×1.2 physical screen. */
const PLANE_W = 2.05
const PLANE_H = 1.15

const CANVAS_W = 768
const CANVAS_H = 432

export function ThoughtMonitorScreen() {
  const stream = useThoughtStream()
  const maxAnisotropy = useThree((s) => s.gl.capabilities.getMaxAnisotropy())

  const { canvas, texture } = useMemo(() => {
    const c = document.createElement('canvas')
    c.width = CANVAS_W
    c.height = CANVAS_H
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    // Oblique viewing angles are the norm at the default camera; anisotropy
    // is what keeps the rows readable instead of smeared.
    t.anisotropy = Math.min(8, maxAnisotropy)
    return { canvas: c, texture: t }
  }, [maxAnisotropy])

  useEffect(() => () => texture.dispose(), [texture])

  useEffect(() => {
    if (!stream) return
    paintThoughtFrame(canvas, stream, { target: texture })
  }, [stream, canvas, texture])

  if (!stream) return null

  return (
    <group position={[LAYOUT.monitorArray.position[0], LAYOUT.monitorArray.position[1] + SCREEN_CY, LAYOUT.monitorArray.position[2]]}>
      <mesh position={[0, 0, OVERLAY_Z]}>
        <planeGeometry args={[PLANE_W, PLANE_H]} />
        <meshBasicMaterial map={texture} transparent toneMapped={false} />
      </mesh>
    </group>
  )
}
