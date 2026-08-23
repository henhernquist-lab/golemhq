import { useRef, useCallback, useSyncExternalStore } from 'react'
import type { CharacterState, Activity, Position } from './types'
import { ACTIVITY_CONFIG } from './constants'

// ───────────────────────────────────────────────────────────────────
// RoomState — central state store for The Room (multi-worker).
//
// Ported for the Golem HQ relocation. The original store held a single
// character; this one holds one CharacterState per worker (keyed by the
// agent's id), so The Room can render every real Golem agent at once
// and prove RoomState scales (Room Phase 4). The per-character contract
// — activity, station, walking, transition — is unchanged; only the
// container grew from one slot to a map.
//
// The store lives outside React's render cycle. Animation logic
// reads/writes via refs in useFrame — no re-renders. The only
// React-visible state is each character's currentActivity string, which
// the status label subscribes to via useSyncExternalStore.
// ───────────────────────────────────────────────────────────────────

export interface RoomStore {
  /** All workers by id. Mutated in place; read via the accessors below. */
  workers: Record<string, CharacterState>
  /** Subscribe to activity changes for a specific worker (UI status label). */
  subscribe: (id: string, callback: () => void) => () => void
  /** Get a worker's current activity for UI consumers. */
  getActivity: (id: string) => Activity
  /** Dispatch a room event that may change a worker's activity. */
  dispatchEvent: (id: string, eventType: Activity) => void
  /** Force an activity change for a worker. */
  setActivity: (id: string, activity: Activity, stationId?: string | null) => void
  /** Begin a walk for a worker. */
  startWalk: (id: string, destination: Position, onComplete?: () => void) => void
  /** Mark a worker's walk complete. */
  finishWalk: (id: string) => void
  /** Tick a worker's store — called every frame. */
  tick: (id: string, delta: number) => void
  /** Ensure a worker's CharacterState exists (called on first sight). */
  ensure: (id: string) => CharacterState
}

function createInitialCharacterState(): CharacterState {
  return {
    activity: 'idle',
    previousActivity: 'idle',
    stationId: 'desk',
    targetStationId: null,
    isWalking: false,
    walkDestination: null,
    pendingActivity: null,
    activityElapsed: 0,
    activityDuration: 6,
    transitionProgress: 1,
    lastEvent: null,
  }
}

function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min)
}

function ensureState(
  workersRef: React.MutableRefObject<Record<string, CharacterState>>,
  id: string,
): CharacterState {
  let s = workersRef.current[id]
  if (!s) {
    s = createInitialCharacterState()
    workersRef.current[id] = s
  }
  return s
}

export function useRoomState(): RoomStore {
  const workersRef = useRef<Record<string, CharacterState>>({})
  const listenersRef = useRef<Map<string, Set<() => void>>>(new Map())
  const activityVersionRef = useRef<Map<string, number>>(new Map())
  const walkCompleteRef = useRef<Map<string, (() => void) | null>>(new Map())
  const arrivalPauseRef = useRef<Map<string, number>>(new Map())

  const notify = useCallback((id: string) => {
    let v = activityVersionRef.current.get(id) ?? 0
    v++
    activityVersionRef.current.set(id, v)
    listenersRef.current.get(id)?.forEach((cb) => cb())
  }, [])

  const subscribe = useCallback(
    (id: string, callback: () => void) => {
      let set = listenersRef.current.get(id)
      if (!set) {
        set = new Set()
        listenersRef.current.set(id, set)
      }
      set.add(callback)
      return () => {
        set!.delete(callback)
      }
    },
    [],
  )

  const ensure = useCallback(
    (id: string) => ensureState(workersRef, id),
    [],
  )

  const getActivity = useCallback(
    (id: string) => ensureState(workersRef, id).activity,
    [],
  )

  const setActivity = useCallback(
    (id: string, activity: Activity, stationId?: string | null) => {
      const s = ensureState(workersRef, id)
      if (s.activity === activity && s.stationId === stationId) return
      s.previousActivity = s.activity
      s.activity = activity
      s.activityElapsed = 0
      const cfg = ACTIVITY_CONFIG[activity]
      s.activityDuration = randRange(cfg.duration.min, cfg.duration.max)
      s.transitionProgress = 0
      if (stationId !== undefined) {
        s.stationId = stationId
        s.targetStationId = null
      }
      notify(id)
    },
    [notify],
  )

  const dispatchEvent = useCallback(
    (id: string, eventType: Activity) => {
      const s = ensureState(workersRef, id)
      s.lastEvent = eventType
    },
    [],
  )

  const startWalk = useCallback(
    (id: string, destination: Position, onComplete?: () => void) => {
      const s = ensureState(workersRef, id)
      s.isWalking = true
      s.walkDestination = destination
      s.previousActivity = s.activity
      s.activity = 'walking'
      walkCompleteRef.current.set(id, onComplete ?? null)
      notify(id)
    },
    [notify],
  )

  const finishWalk = useCallback((id: string) => {
    const s = ensureState(workersRef, id)
    s.isWalking = false
    s.walkDestination = null
    arrivalPauseRef.current.set(id, 0.5)
    const onComplete = walkCompleteRef.current.get(id) ?? null
    walkCompleteRef.current.set(id, null)
    if (onComplete) onComplete()
  }, [])

  const tick = useCallback((id: string, delta: number) => {
    const s = ensureState(workersRef, id)

    if ((arrivalPauseRef.current.get(id) ?? 0) > 0) {
      arrivalPauseRef.current.set(id, (arrivalPauseRef.current.get(id) ?? 0) - delta)
      return
    }

    if (s.transitionProgress < 1) {
      s.transitionProgress = Math.min(1, s.transitionProgress + delta * 3)
    }

    if (s.isWalking || s.activity === 'walking') return

    s.activityElapsed += delta
    if (s.activityElapsed >= s.activityDuration) {
      // The activity manager's tick will handle the transition.
    }
  }, [])

  /* eslint-disable react-hooks/refs */
  return {
    workers: workersRef.current,
    subscribe,
    getActivity,
    dispatchEvent,
    setActivity,
    startWalk,
    finishWalk,
    tick,
    ensure,
  }
  /* eslint-enable react-hooks/refs */
}

/**
 * useActivitySnapshot — subscribes to one worker and returns its current
 * activity label. Only this triggers React re-renders (for the status label).
 */
export function useActivitySnapshot(
  store: RoomStore,
  id: string,
): { activity: Activity; label: string } {
  const snapshot = useSyncExternalStore(
    useCallback((cb) => store.subscribe(id, cb), [store, id]),
    () => ACTIVITY_CONFIG[store.getActivity(id)].label,
    () => ACTIVITY_CONFIG[store.getActivity(id)].label,
  )
  const activity = store.getActivity(id)
  return { activity, label: snapshot }
}
