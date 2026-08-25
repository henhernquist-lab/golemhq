'use client'

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import type { Position } from './types'
import { ACTION_ROUTES, type AtelierNavAction } from './navigation'
import { ANIM, COLORS } from './constants'

// ───────────────────────────────────────────────────────────────────
// Object hotspots — interaction volumes over the room's physical
// objects. Each hotspot maps one zone to ONE conceptual action from
// the navigation layer; no hrefs live here.
//
// Presentation (pass 4): the hitbox itself stays invisible; what you
// see is a set of CORNER BRACKETS hugging the object — a targeting
// reticle, not a wireframe crate. The brackets breathe faintly with a
// per-zone phase so interactive objects are discoverable without any
// label floating in the room; hovering fades them up plus a barely-
// there sheen over the volume; focusing a zone (camera glide) flares
// its brackets once and lets them decay back. All of it is driven via
// refs in useFrame — zero React re-renders.
//
// Geometry note: boxes are sized so zones never overlap on any ray —
// the workstation sits low (y ≤ 1.1), the monitor array floats above
// it (y ≥ 1.2), so clicking a screen never reads as "desk".
//
// FOCUS_AGENT is deliberately NOT a hotspot — Golem's own meshes are
// clickable (CharacterController.onCharacterClick), which is more
// precise than any proxy volume.
// ───────────────────────────────────────────────────────────────────

export interface HotspotHover {
  id: string
  action: Exclude<AtelierNavAction, 'FOCUS_AGENT'>
  /** Pointer position in viewport pixels — anchors the context label. */
  x: number
  y: number
}

interface HotspotDef {
  id: string
  /** Route-bound action — FOCUS_AGENT is excluded by design. */
  action: Exclude<AtelierNavAction, 'FOCUS_AGENT'>
  position: Position
  args: [number, number, number]
}

/** Physical-object → action map, positioned per LAYOUT in constants.ts. */
const HOTSPOTS: HotspotDef[] = [
  {
    // Main workstation: desk surface + machine tower + chair.
    id: 'workstation',
    action: 'OPEN_COMMAND',
    position: [-1.4, 0.55, -3.2],
    args: [4.6, 1.1, 2.5],
  },
  {
    // Monitor array — the active agent workspace on screen.
    id: 'monitor-array',
    action: 'OPEN_FORGE',
    position: [-1.4, 1.95, -3.95],
    args: [4.4, 1.5, 1.2],
  },
  {
    // Whiteboard / mission board on the left wall.
    id: 'whiteboard',
    action: 'OPEN_MISSIONS',
    position: [-6.25, 2.0, -0.6],
    args: [0.7, 2.1, 3.6],
  },
  {
    // Forge racks + service terminal against the right wall.
    id: 'forge-racks',
    action: 'OPEN_FORGE',
    position: [6.0, 1.15, -2.95],
    args: [1.0, 2.4, 2.7],
  },
  {
    // Agent ops bench under the window.
    id: 'ops-bench',
    action: 'OPEN_AGENCY',
    position: [5.75, 1.0, 0.6],
    args: [1.1, 2.0, 2.8],
  },
]

/**
 * Corner-bracket line segments for one box size: at each of the eight
 * corners, a short stub along every axis pointing into the volume.
 * Built in LOCAL space against the box's real dimensions so the stubs
 * stay crisp and evenly proportioned at any zone size.
 */
function buildBracketPositions(args: [number, number, number]): Float32Array {
  const [w, h, d] = args
  const stub = Math.min(w, h, d) * 0.22
  const hw = w / 2
  const hh = h / 2
  const hd = d / 2
  const pts: number[] = []
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cx = sx * hw
        const cy = sy * hh
        const cz = sz * hd
        pts.push(cx, cy, cz, cx - sx * stub, cy, cz)
        pts.push(cx, cy, cz, cx, cy - sy * stub, cz)
        pts.push(cx, cy, cz, cx, cy, cz - sz * stub)
      }
    }
  }
  return new Float32Array(pts)
}

interface ObjectHotspotsProps {
  onAction: (action: Exclude<AtelierNavAction, 'FOCUS_AGENT'>) => void
  onHover: (hover: HotspotHover | null) => void
  /** Zone currently under a camera focus glide — flares once, decays. */
  focusedId?: string | null
}

/**
 * Click targets with quiet hover affordances rendered inside the Canvas.
 * Emits conceptual actions upward; feedback = breathing corner brackets,
 * a fading sheen here, cursor + label via onHover so HTML chrome stays
 * out of WebGL.
 */
export function ObjectHotspots({ onAction, onHover, focusedId }: ObjectHotspotsProps) {
  const hoveredIdRef = useRef<string | null>(null)
  const fillMatsRef = useRef<Array<THREE.MeshBasicMaterial | null>>([])
  const lineMatsRef = useRef<Array<THREE.LineBasicMaterial | null>>([])
  // One flash envelope per zone: kicked to 1 when focusedId lands on it,
  // decayed exponentially in the frame loop.
  const flashRef = useRef<number[]>(HOTSPOTS.map(() => 0))

  useEffect(() => {
    if (!focusedId) return
    const i = HOTSPOTS.findIndex((def) => def.id === focusedId)
    if (i >= 0) flashRef.current[i] = 1
  }, [focusedId])

  // Bracket geometry per zone — static defs, built once.
  const bracketGeos = useMemo(
    () =>
      HOTSPOTS.map((def) => {
        const geo = new THREE.BufferGeometry()
        geo.setAttribute('position', new THREE.BufferAttribute(buildBracketPositions(def.args), 3))
        return geo
      }),
    [],
  )
  useEffect(
    () => () => {
      bracketGeos.forEach((g) => g.dispose())
    },
    [bracketGeos],
  )

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime
    const k = 1 - Math.exp(-ANIM.hoverFadeRate * delta)
    HOTSPOTS.forEach((def, i) => {
      const hovered = hoveredIdRef.current === def.id ? 1 : 0
      const flash = flashRef.current[i]
      if (flash > 0.001) flashRef.current[i] = flash * Math.exp(-ANIM.focusFlashDecay * delta)
      // Idle shimmer: slow staggered breath so zones read as live without hover.
      const idle =
        ANIM.hotspotIdleOpacity *
        (0.72 + 0.28 * Math.sin(t * ANIM.hotspotShimmerSpeed + i * 1.7))
      const outlineTarget = Math.max(hovered * ANIM.hoverOutlineOpacity, idle + flash * ANIM.focusFlashOpacity)
      const fill = fillMatsRef.current[i]
      const line = lineMatsRef.current[i]
      if (fill) fill.opacity += (ANIM.hoverSheenOpacity * hovered - fill.opacity) * k
      if (line) line.opacity += (outlineTarget - line.opacity) * k
    })
  })

  // Ignore "clicks" that were really orbit drags — R3F's delta is the
  // pointer travel in pixels between pointerdown and pointerup.
  const handleClick = useCallback(
    (e: ThreeEvent<MouseEvent>, def: HotspotDef) => {
      e.stopPropagation()
      if (e.delta > 5) return
      onAction(def.action)
    },
    [onAction],
  )

  const handleOver = useCallback(
    (e: ThreeEvent<PointerEvent>, def: HotspotDef) => {
      e.stopPropagation()
      hoveredIdRef.current = def.id
      document.body.style.cursor = 'pointer'
      onHover({ id: def.id, action: def.action, x: e.clientX, y: e.clientY })
    },
    [onHover],
  )

  // Stream pointer moves so the HTML label trails the cursor. Throttled to
  // a 3px travel budget — smooth enough to feel attached, cheap enough to
  // ignore.
  const lastMoveRef = useRef({ x: -99, y: -99 })
  const handleMove = useCallback(
    (e: ThreeEvent<PointerEvent>, def: HotspotDef) => {
      if (hoveredIdRef.current !== def.id) return
      const dx = e.clientX - lastMoveRef.current.x
      const dy = e.clientY - lastMoveRef.current.y
      if (Math.abs(dx) + Math.abs(dy) < 3) return
      lastMoveRef.current = { x: e.clientX, y: e.clientY }
      onHover({ id: def.id, action: def.action, x: e.clientX, y: e.clientY })
    },
    [onHover],
  )

  const handleOut = useCallback(() => {
    hoveredIdRef.current = null
    document.body.style.cursor = ''
    onHover(null)
  }, [onHover])

  return (
    <group>
      {HOTSPOTS.map((def, i) => (
        <group key={def.id} position={def.position}>
          {/* Sheen fill */}
          <mesh
            scale={def.args}
            onClick={(e) => handleClick(e, def)}
            onPointerOver={(e) => handleOver(e, def)}
            onPointerMove={(e) => handleMove(e, def)}
            onPointerOut={handleOut}
          >
            <boxGeometry args={[1, 1, 1]} />
            <meshBasicMaterial
              ref={(m) => {
                fillMatsRef.current[i] = m
              }}
              color={COLORS.primary}
              transparent
              opacity={0}
              depthWrite={false}
            />
          </mesh>
          {/* Corner brackets — reads as a designed reticle, not a hitbox */}
          <lineSegments geometry={bracketGeos[i]} raycast={() => null}>
            <lineBasicMaterial
              ref={(m) => {
                lineMatsRef.current[i] = m
              }}
              color={COLORS.primary}
              transparent
              opacity={ANIM.hotspotIdleOpacity}
              depthWrite={false}
            />
          </lineSegments>
        </group>
      ))}
    </group>
  )
}

/** Overlay-facing metadata for a hovered hotspot. */
export function hotspotLabel(action: Exclude<AtelierNavAction, 'FOCUS_AGENT'>): string {
  return ACTION_ROUTES[action].label
}
