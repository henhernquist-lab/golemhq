// ───────────────────────────────────────────────────────────────────
// The Room — navigation action layer
//
// The single place where Atelier objects meet Golem HQ routes. 3D
// components never call the router and never hardcode hrefs — they
// dispatch a conceptual action (OPEN_MISSIONS, FOCUS_TERMINAL, …)
// through this module, which owns the mapping to the app's existing
// routing conventions:
//
//   /forge                — unified workspace, default tab = Forge
//   /forge?tab=command    — Command view (IDE terminals)      [allowlisted in forge/page.tsx]
//   /forge?tab=missions   — Missions spine                    [allowlisted in forge/page.tsx]
//   /forge?tab=agency     — Agency org chart                  [allowlisted in forge/page.tsx]
//
// Returning context: every surface here can deep-link back with
// /atelier?from=<surface> (&state=working|idle) — see
// SURFACE_ENTRY_EVENTS in constants.ts. The workspace keeps its active
// tab/mode across round trips (localStorage keys golem.workspace.tab /
// golem.drive.mode), so Atelier ⇄ surface navigation does not strand
// the user on a default tab.
// ───────────────────────────────────────────────────────────────────

/** Conceptual navigation actions an Atelier object can request. */
export type AtelierNavAction =
  | 'OPEN_COMMAND' // main workstation → Command view
  | 'OPEN_FORGE' // monitor array / forge racks → active agent workspace
  | 'OPEN_MISSIONS' // whiteboard → missions spine
  | 'OPEN_AGENCY' // ops bench → agency org chart
  | 'FOCUS_AGENT' // golem → in-room worker HUD + camera (no route change)
  | 'FOCUS_TASK' // task context → missions tab
  | 'FOCUS_TERMINAL' // terminal context → command tab

/** A route-bound action: dispatched via the Next.js router. */
export interface ActionRoute {
  /** Destination href — an existing route, preserved as-is. */
  href: string
  /** Short label for UI affordances. */
  label: string
  /** What "opening" this surface means, for tooltips/hints. */
  description: string
}

/**
 * Route table. Values are real destinations verified against src/app/
 * (forge page primary-tab allowlist accepts exactly command|missions|
 * agency|forge). FOCUS_AGENT is intentionally absent — it stays inside
 * the room (camera + HUD) instead of navigating.
 */
export const ACTION_ROUTES: Record<Exclude<AtelierNavAction, 'FOCUS_AGENT'>, ActionRoute> = {
  OPEN_COMMAND: {
    href: '/forge?tab=command',
    label: 'Command',
    description: 'IDE terminals — the live command center',
  },
  OPEN_FORGE: {
    href: '/forge',
    label: 'The Forge',
    description: 'Active agent workspace',
  },
  OPEN_MISSIONS: {
    href: '/forge?tab=missions',
    label: 'Missions',
    description: 'Mission spine — tasks, roster, evidence',
  },
  OPEN_AGENCY: {
    href: '/forge?tab=agency',
    label: 'Agency',
    description: 'Org chart — agents, pause/resume, audits',
  },
  FOCUS_TASK: {
    href: '/forge?tab=missions',
    label: 'Open task',
    description: 'Current task on the mission spine',
  },
  FOCUS_TERMINAL: {
    href: '/forge?tab=command',
    label: 'Open terminal',
    description: 'Live terminals in Command view',
  },
}

/** True when the action moves the user to another surface. */
export function isRouteAction(action: AtelierNavAction): boolean {
  return action !== 'FOCUS_AGENT'
}

/** Type-safe href lookup for route actions. */
export function actionHref(action: Exclude<AtelierNavAction, 'FOCUS_AGENT'>): string {
  return ACTION_ROUTES[action].href
}
