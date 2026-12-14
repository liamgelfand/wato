import type { SessionState } from './session'

/** Top-level routes that make sense without a session. */
const SIGNED_OUT_ROUTES = new Set(['onboarding', 'login', 'signup', 'verify-email'])

/**
 * Where the app must send the user for this session state, or null to leave them where they are.
 * `first` is the first route segment (e.g. "(tabs)", "login").
 */
export function redirectFor(state: SessionState, first: string | undefined): string | null {
  if (state.status === 'loading') return null
  if (state.status === 'signedOut') {
    return first && SIGNED_OUT_ROUTES.has(first) ? null : '/onboarding'
  }
  // Accounts from before the age gate cannot use friends/groups until they confirm.
  if (!state.user.ageConfirmed) return first === 'age-confirm' ? null : '/age-confirm'
  if (first === 'age-confirm' || (first && SIGNED_OUT_ROUTES.has(first))) return '/'
  return null
}
