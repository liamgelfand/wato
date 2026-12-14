import { selfProfileSchema } from '@wato/contracts'
import type { TokenSource } from '../api-v2/client'
import { isApiError } from '../api-v2/errors'
import type { SelfProfile, TokenResponse } from '../api-v2/endpoints'

/** Persistent part of a session. The access token is memory-only (15 minute lifetime). */
export type StoredSession = { refreshToken: string; user: SelfProfile }

/** Tolerates corrupt or outdated entries by returning null (the user just signs in again). */
export function parseStoredSession(raw: string): StoredSession | null {
  try {
    const data = JSON.parse(raw) as { refreshToken?: unknown; user?: unknown }
    const user = selfProfileSchema.safeParse(data.user)
    if (typeof data.refreshToken !== 'string' || !data.refreshToken || !user.success) return null
    return { refreshToken: data.refreshToken, user: user.data }
  } catch {
    return null
  }
}

export interface SessionStorage {
  load(): Promise<StoredSession | null>
  save(session: StoredSession): Promise<void>
  clear(): Promise<void>
}

export type SessionState =
  | { status: 'loading'; user: null }
  | { status: 'signedOut'; user: null }
  | { status: 'signedIn'; user: SelfProfile }

type Options = {
  storage: SessionStorage
  /** Calls POST /auth/refresh. Must not itself use session auth. */
  refreshCall: (refreshToken: string) => Promise<TokenResponse>
  /** Best-effort POST /auth/logout with the current access token. */
  logoutCall?: () => Promise<void>
  /** Runs whenever the session ends locally (sign-out, deletion, rejected refresh): e.g. drop a push token. */
  onSessionEnded?: () => Promise<void> | void
}

/**
 * Owns the session: tokens, persistence, and refresh-token rotation.
 *
 * Refresh tokens are single use. Reusing one revokes the whole session family server side, so:
 * - refreshes are single-flight (concurrent 401s share one rotation),
 * - the rotated token is persisted before anyone is handed the new access token,
 * - a 4xx from refresh means the session is dead and is wiped; network errors and 5xx keep it.
 */
export class SessionManager implements TokenSource {
  private state: SessionState = { status: 'loading', user: null }
  private accessToken: string | null = null
  private refreshToken: string | null = null
  private inflight: Promise<string | null> | null = null
  /** Bumped when the session ends so an in-flight refresh cannot resurrect it. */
  private epoch = 0
  private listeners = new Set<() => void>()

  constructor(private readonly opts: Options) {}

  getState = () => this.state

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  getAccessToken() {
    return this.accessToken
  }

  /** Restore from storage. Does not hit the network: the first API call refreshes on demand. */
  async bootstrap() {
    let stored: StoredSession | null = null
    try {
      stored = await this.opts.storage.load()
    } catch {
      // Unreadable keychain entry: treat as signed out rather than crash on launch.
    }
    if (!stored) return this.set({ status: 'signedOut', user: null })
    this.refreshToken = stored.refreshToken
    this.set({ status: 'signedIn', user: stored.user })
  }

  /** Adopt a login/verify/social/refresh response. */
  async adopt(tokens: TokenResponse) {
    await this.opts.storage.save({ refreshToken: tokens.refreshToken, user: tokens.user })
    this.accessToken = tokens.accessToken
    this.refreshToken = tokens.refreshToken
    this.set({ status: 'signedIn', user: tokens.user })
  }

  /** Update the cached profile after an edit, age confirmation, or edu verification. */
  async updateUser(user: SelfProfile) {
    if (this.state.status !== 'signedIn' || !this.refreshToken) return
    await this.opts.storage.save({ refreshToken: this.refreshToken, user })
    this.set({ status: 'signedIn', user })
  }

  refresh(stale: string | null): Promise<string | null> {
    // Someone already rotated since this caller's token failed: use theirs.
    if (!this.inflight && this.accessToken && this.accessToken !== stale) return Promise.resolve(this.accessToken)
    if (this.inflight) return this.inflight
    this.inflight = this.rotate().finally(() => {
      this.inflight = null
    })
    return this.inflight
  }

  private async rotate(): Promise<string | null> {
    const token = this.refreshToken
    if (!token) {
      await this.wipe()
      return null
    }
    const epoch = this.epoch
    try {
      const res = await this.opts.refreshCall(token)
      if (epoch !== this.epoch) return null
      await this.adopt(res)
      return res.accessToken
    } catch (e) {
      // The session ended or was replaced while this refresh was in flight: its outcome is irrelevant,
      // and wiping here would sign out whoever signed in since.
      if (epoch !== this.epoch) return null
      // Rejected (expired, revoked, or reuse detected): the session is over. Anything else is transient.
      if (isApiError(e) && e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 408) {
        await this.wipe()
        return null
      }
      throw e
    }
  }

  async signOut() {
    try {
      // After a cold start there is no access token yet, and logout needs one: get it first.
      if (!this.accessToken && this.refreshToken) await this.refresh(null)
      if (this.accessToken) await this.opts.logoutCall?.()
    } catch {
      // The server session may linger until it expires; local state must still go.
    }
    await this.wipe()
  }

  /**
   * End the session locally without telling the server (it is already gone, e.g. after account deletion):
   * clears secure storage and memory, runs the cleanup hook, and signs out so the route gate takes over.
   */
  async endSession() {
    await this.wipe()
  }

  private async wipe() {
    this.epoch++
    this.accessToken = null
    this.refreshToken = null
    try {
      await this.opts.storage.clear()
    } catch {
      // Nothing more to do; in-memory state is already cleared.
    }
    try {
      await this.opts.onSessionEnded?.()
    } catch {
      // Cleanup is best effort.
    }
    this.set({ status: 'signedOut', user: null })
  }

  private set(next: SessionState) {
    this.state = next
    this.listeners.forEach((fn) => fn())
  }
}
