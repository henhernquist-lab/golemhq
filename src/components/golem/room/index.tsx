'use client'

import dynamic from 'next/dynamic'
import { LoadingScreen } from './atelier-loading'

/**
 * The Room — client-only lazy-loaded 3D headquarters, relocated into the
 * Golem HQ workspace.
 *
 * next/dynamic with ssr: false ensures:
 *   1. Three.js / WebGL never runs on the server
 *   2. Normal users don't pay the bundle cost until they navigate here
 *   3. The loading screen shows during chunk download + scene init
 *
 * This is the single entry point. The /golem route (and the Golem HQ
 * primary tab in /forge) imports this component.
 */
const Scene = dynamic(
  () => import('./scene').then((mod) => mod.Scene),
  {
    ssr: false,
    loading: () => <LoadingScreen />,
  },
)

export function Room() {
  return <Scene />
}