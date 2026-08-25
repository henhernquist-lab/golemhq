// thought-float — the terminal-style panel floating above Golem's head,
// streaming what the live agent is actually doing. Second required surface
// alongside the monitor wall (thought-monitor-screen.tsx).
//
// Anchoring: the character's world position lives on its internal group
// ref (character.tsx), but while working it stands at its STATION's
// standPosition — fixed, known coordinates. So the panel reads
// store.character imperatively per frame (stationId / walking state),
// positions itself over the station, fades out while Golem is in transit,
// and eases back in on arrival. No edits to the character mesh, no
// re-renders, no tracking of walker internals.
//
// Idle rooms render nothing here: no live stream, no panel.

'use client'

import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { OFFICE_ROOM, STATIONS } from './constants'
import type { RoomStore } from './room-state'
import { useThoughtStream } from './use-thought-stream'
import { paintThoughtFrame } from './thought-canvas'

/** Above the speech bubble (y 2.32) with clearance for the panel half-height. */
const FLOAT_Y = 2.84
const PLANE_W = 1.06
const PLANE_H = 0.6
const CANVAS_W = 768
const CANVAS_H = 432

/** Opacity ease rate (per second) for the walk-transit fade. */
const FADE_RATE = 5

export function ThoughtFloat({ store }: { store: RoomStore }) {
  const stream = useThoughtStream()
  const maxAnisotropy = useThree((s) => s.gl.capabilities.getMaxAnisotropy())

  const groupRef = useRef<THREE.Group>(null)
  const matRef = useRef<THREE.MeshBasicMaterial>(null)
  const opacityRef = useRef(0)

  const { canvas, texture } = useMemo(() => {
    const c = document.createElement('canvas')
    c.width = CANVAS_W
    c.height = CANVAS_H
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = Math.min(8, maxAnisotropy)
    return { canvas: c, texture: t }
  }, [maxAnisotropy])

  useEffect(() => () => texture.dispose(), [texture])

  useEffect(() => {
    if (!stream) return
    paintThoughtFrame(canvas, stream, { target: texture })
  }, [stream, canvas, texture])

  // Scratch vectors hoisted — zero allocation per frame.
  const camDir = useRef(new THREE.Vector3())

  useFrame((state, delta) => {
    const group = groupRef.current
    const mat = matRef.current
    if (!group || !mat) return

    // Anchor over the station Golem is parked at (fall back to spawn).
    const s = store.character
    const station = STATIONS.find((st) => st.id === s.stationId)
    const base = station ? station.standPosition : OFFICE_ROOM.characterSpawn

    // Transit fade — the panel belongs to WORK, not to the walk between work.
    const walking = s.isWalking || s.activity === 'walking'
    const target = walking || !stream ? 0 : 0.96
    opacityRef.current += (target - opacityRef.current) * Math.min(1, delta * FADE_RATE)
    mat.opacity = opacityRef.current
    group.visible = opacityRef.current > 0.02
    if (!group.visible) return

    // Gentle hover bob — alive, never bouncy.
    const t = state.clock.elapsedTime
    group.position.set(base[0], base[1] + FLOAT_Y + Math.sin(t * 0.9) * 0.022, base[2])

    // Yaw-only facing so the rows stay readable from any orbit position.
    camDir.current.set(state.camera.position.x - group.position.x, 0, state.camera.position.z - group.position.z)
    const targetYaw = Math.atan2(camDir.current.x, camDir.current.z)
    let dy = targetYaw - group.rotation.y
    while (dy > Math.PI) dy -= Math.PI * 2
    while (dy < -Math.PI) dy += Math.PI * 2
    group.rotation.y += dy * Math.min(1, delta * 3)
  })

  if (!stream) return null

  return (
    <group ref={groupRef} visible={false}>
      <mesh>
        <planeGeometry args={[PLANE_W, PLANE_H]} />
        <meshBasicMaterial ref={matRef} map={texture} transparent opacity={0} toneMapped={false} depthWrite={false} />
      </mesh>
    </group>
  )
}
