import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { router, useSegments } from 'expo-router'
import { api, auth, session } from '../../lib/auth/runtime'
import { redirectFor } from '../../lib/auth/gate'

/** Restores the session once, then keeps the route in step with it (sign-out anywhere returns to onboarding). */
export function AuthGate({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(session.subscribe, session.getState)
  const segments = useSegments()
  const first = segments[0] as string | undefined

  useEffect(() => {
    void session.bootstrap()
  }, [])

  useEffect(() => {
    const target = redirectFor(state, first)
    if (target) router.replace(target as never)
  }, [state, first])

  return <>{children}</>
}

export function useSession() {
  return useSyncExternalStore(session.subscribe, session.getState)
}

/** The signed-in user. Only call from screens behind the gate. */
export function useCurrentUser() {
  const state = useSession()
  if (state.status !== 'signedIn') throw new Error('useCurrentUser outside a signed-in screen')
  return state.user
}

export { api, auth }
