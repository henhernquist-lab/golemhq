import { redirect } from 'next/navigation'

// The Room was relocated into the Golem HQ workspace (see /golem and the
// "The Room" primary tab in /forge). Redirect the old /atelier URL so it
// keeps working without maintaining a second, differently-sourced 3D HQ.
export default function AtelierRedirect() {
  redirect('/golem')
}
