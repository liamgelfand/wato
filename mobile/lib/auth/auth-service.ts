import type { Endpoints } from '../api-v2/endpoints'
import { isApiError } from '../api-v2/errors'
import type { SessionManager } from './session'
import type { SocialAuthProvider } from './providers'

export type SocialResult =
  | { status: 'signedIn' }
  | { status: 'cancelled' }
  /** The provider account is new: collect a date of birth, then call `complete`. Reuses the same token. */
  | { status: 'needsDateOfBirth'; complete: (dateOfBirth: string) => Promise<SocialResult> }

export type AuthService = ReturnType<typeof createAuthService>

type Deps = {
  api: Endpoints
  session: SessionManager
  deviceName?: string
}

/** Orchestrates API calls and session adoption so screens stay declarative. */
export function createAuthService({ api, session, deviceName }: Deps) {
  const device = deviceName ? { deviceName } : {}

  return {
    async login(email: string, password: string) {
      await session.adopt(await api.auth.login({ email, password, ...device }))
    },

    /** Sends the verification code. Always resolves the same way for new and existing emails. */
    async register(input: { email: string; username: string; password: string; dateOfBirth: string }) {
      await api.auth.register(input)
    },

    async verifyEmail(email: string, code: string, password: string) {
      await session.adopt(await api.auth.verifyEmail({ email, code, password, ...device }))
    },

    /**
     * Apple / Google. The provider yields an identity token; the API verifies it and either signs in,
     * links, or (with a date of birth) creates the account. On AGE_REQUIRED the result carries `complete`,
     * which retries with the same credential, so the user sees the provider sheet only once.
     */
    async socialSignIn(provider: SocialAuthProvider): Promise<SocialResult> {
      const cred = await provider.signIn()
      if (!cred) return { status: 'cancelled' }
      const send = async (dateOfBirth?: string): Promise<SocialResult> => {
        try {
          const call = provider.id === 'apple' ? api.auth.apple : api.auth.google
          await session.adopt(await call({ ...cred, ...(dateOfBirth ? { dateOfBirth } : {}), ...device }))
          return { status: 'signedIn' }
        } catch (e) {
          if (isApiError(e) && e.code === 'AGE_REQUIRED' && !dateOfBirth) {
            return { status: 'needsDateOfBirth', complete: send }
          }
          throw e
        }
      }
      return send()
    },

    async confirmAge(dateOfBirth: string) {
      await api.users.confirmAge(dateOfBirth)
      await session.updateUser(await api.users.me())
    },

    async refreshProfile() {
      const me = await api.users.me()
      await session.updateUser(me)
      return me
    },

    /**
     * Permanently deletes the account (needs the emailed code, and the password if the account has one),
     * then ends the session locally so the route gate returns to onboarding.
     */
    async deleteAccount(code: string, password?: string) {
      await api.users.deleteAccount({ code, ...(password ? { password } : {}) })
      await session.endSession()
    },

    signOut: () => session.signOut(),
  }
}
