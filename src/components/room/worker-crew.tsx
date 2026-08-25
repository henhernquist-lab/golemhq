'use client'

// worker-crew — the rest of the floor.
//
// The hero Golem (CharacterController driven by ActivityManager) is THE
// protagonist at the main desk. The crew is everyone else: one figure per
// enabled roster agent, rendered from the SAME shared geometry/materials
// and the SAME pose/state system, standing at a fixed spot on the floor.
//
// Hard rules this component follows:
//
//   Real state only. A figure's activity maps 1:1 from its live agent
//   state (running/validating → inspecting, failed → error, else idle).
//   Nothing simulates work that isn't happening; idle figures simply
//   stand and breathe.
//
//   Bubbles are earned. DOM overlays cost real frame budget ×17, so a
//   figure shows its speech bubble ONLY while active, selected or
//   hovered. Everyone else reads state through pose + visor alone.
//
//   Variation without lore. Figures differ by deterministic proportion
//   deltas and oscillator phase only (character-resources.agentVariant) —
//   no names on chests, no per-agent colors, no invented personality.
//
//   Placement is provisional until room layout owns it. Spots below sit
//   in open circulation floor / station aprons derived from LAYOUT, clear
//   of furniture footprints and the hero's desk chair.

import { useMemo, useState } from 'react'
import { CharacterController } from './character'
import { agentVariant } from './character-resources'
import { ACTIVITY_CONFIG } from './constants'
import { useRoomState } from './room-state'
import { useWorkspaceSnapshot, type WorkspaceAgentLive } from '../../lib/workspace-state'
import type { Activity, Position } from './types'

interface CrewSpot {
  position: Position
  /** Y rotation the figure faces while at this spot. */
  rotY: number
}

/**
 * Crew standing spots — open floor + station aprons only. The hero owns
 * the desk chair area; nobody stands on the rug crest or inside a
 * furniture footprint. Order matters only as assignment priority.
 */
const CREW_SPOTS: CrewSpot[] = [
  // Monitor-array apron (facing the screens)
  { position: [-2.75, 0, -2.85], rotY: -0.35 },
  { position: [-0.55, 0, -3.05], rotY: 0.25 },
  { position: [0.15, 0, -2.6], rotY: 0.5 },
  { position: [-2.1, 0, -3.15], rotY: -0.15 },
  // Mission board wall
  { position: [-4.7, 0, -0.6], rotY: Math.PI / 2 },
  { position: [-4.75, 0, 0.45], rotY: Math.PI / 2.4 },
  // Forge racks apron
  { position: [4.8, 0, -3.1], rotY: -Math.PI / 2 },
  { position: [4.85, 0, -2.25], rotY: -Math.PI / 2 },
  // Ops bench / window wall
  { position: [4.65, 0, 0.2], rotY: -Math.PI / 2 },
  { position: [4.7, 0, 1.05], rotY: -Math.PI / 1.8 },
  { position: [3.9, 0, 1.9], rotY: -Math.PI / 2.6 },
  // Break corner apron
  { position: [-3.85, 0, 2.95], rotY: Math.PI * 0.72 },
  // Circulation floor — keeps mid-room from reading empty
  { position: [2.5, 0, -2.3], rotY: 2.6 },
  { position: [2.9, 0, -0.5], rotY: 3.0 },
  { position: [1.6, 0, 1.7], rotY: 3.6 },
  { position: [-0.5, 0, 2.7], rotY: 4.2 },
  { position: [-2.9, 0, 1.9], rotY: 5.1 },
  { position: [0.9, 0, -1.35], rotY: 2.9 },
]

/** Safety valve against pathological rosters, not an expected limit. */
const MAX_CREW = 24

/** Map a live agent state onto the room's activity vocabulary. */
function crewActivity(live: WorkspaceAgentLive['live']): Activity {
  if (live === 'running' || live === 'validating') return 'inspecting'
  if (live === 'failed') return 'error'
  return 'idle'
}

/** One line, real context only — shown while active/selected/hovered. */
function crewBubbleLine(a: WorkspaceAgentLive): string {
  const what = a.currentTaskTitle ?? a.detail ?? ACTIVITY_CONFIG[crewActivity(a.live)].label
  return `${a.name} · ${what}`
}

export function WorkerCrew({
  selectedId,
  onSelect,
}: {
  selectedId: string | null
  onSelect: (id: string | null) => void
}) {
  // Crew shares the hero's RoomStore shell for prop compatibility but is
  // fully override-driven — nothing in the store is read while an
  // activityOverride is set.
  const store = useRoomState()
  const ws = useWorkspaceSnapshot()
  const [hoveredId, setHoveredId] = useState<string | null>(null)

  const crew = useMemo(() => {
    const agents = ws.agents.filter((a) => a.enabled).slice(0, MAX_CREW)
    // Stable assignment: sort by name so a roster reorder never shuffles
    // who stands where.
    const ordered = [...agents].sort((a, b) => a.name.localeCompare(b.name))
    return ordered.map((agent, i) => {
      const spot = CREW_SPOTS[i % CREW_SPOTS.length]
      const variant = agentVariant(agent.id)
      // Small deterministic scatter so same-spot figures never stack.
      const jx = Math.sin(variant.phase * 3.7) * 0.26
      const jz = Math.cos(variant.phase * 2.9) * 0.26
      return {
        agent,
        position: [spot.position[0] + jx, spot.position[1], spot.position[2] + jz] as Position,
        rotY: spot.rotY,
        variant,
        activity: crewActivity(agent.live),
      }
    })
  }, [ws])

  return (
    <>
      {crew.map(({ agent, position, rotY, variant, activity }) => {
        const active = agent.live === 'running' || agent.live === 'validating'
        const selected = selectedId === agent.id
        const hovered = hoveredId === agent.id
        const showBubble = active || selected || hovered
        return (
          <CharacterController
            key={agent.id}
            store={store}
            spawnPosition={position}
            rotationY={rotY}
            variant={variant}
            activityOverride={activity}
            stationOverride={null}
            bubbleVisible={showBubble}
            bubbleLines={showBubble ? [crewBubbleLine(agent)] : null}
            highlighted={hovered || selected}
            onHoverChange={(h) => setHoveredId((cur) => (h ? agent.id : cur === agent.id ? null : cur))}
            onCharacterClick={() => onSelect(selected ? null : agent.id)}
          />
        )
      })}
    </>
  )
}
