import { Room } from '@/components/golem/room'

export const metadata = {
  title: 'The Room — Golem HQ',
  description: 'Golem HQ 3D workspace — a living visualization of real agent activity',
}

export const dynamic = 'force-dynamic'

export default function RoomPage() {
  // The Room renders one character per real Golem agent, driven by the
  // real mission_events derivation (see /api/golem-hq). No entry context
  // from a surface — it shows the whole roster's live state at once.
  return <Room />
}
