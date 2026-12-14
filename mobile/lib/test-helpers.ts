import type { SelfProfile, TokenResponse } from './api-v2/endpoints'
import type { SessionStorage, StoredSession } from './auth/session'

export const testUser: SelfProfile = {
  id: 'user_1',
  email: 'ada@example.edu',
  username: 'ada',
  displayName: 'Ada',
  avatarUrl: null,
  createdAt: '2025-01-01T00:00:00.000Z',
  bio: null,
  isPrivate: false,
  campus: null,
  emailVerified: true,
  eduVerified: false,
  ageConfirmed: true,
  hasPassword: true,
}

export function tokens(n: number, user: SelfProfile = testUser): TokenResponse {
  return { accessToken: `access-${n}`, refreshToken: `refresh-${n}`, expiresIn: 900, user }
}

export class MemoryStorage implements SessionStorage {
  value: StoredSession | null = null
  saves = 0
  constructor(initial: StoredSession | null = null) {
    this.value = initial
  }
  async load() {
    return this.value
  }
  async save(s: StoredSession) {
    this.saves++
    this.value = s
  }
  async clear() {
    this.value = null
  }
}

export type Call = { method: string; url: string; headers: Record<string, string>; body: unknown }

/** A scripted fetch: each call shifts the next responder. Records requests. */
export function fakeFetch(...script: Array<(call: Call) => Response | Promise<Response>>) {
  const calls: Call[] = []
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? 'GET',
      url: String(input),
      headers: { ...((init?.headers as Record<string, string>) ?? {}) },
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    }
    calls.push(call)
    const next = script.shift()
    if (!next) throw new Error(`unexpected request: ${call.method} ${call.url}`)
    return next(call)
  }) as typeof fetch
  return { fetch: impl, calls }
}

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) => () =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

export const empty = (status = 204) => () => new Response(null, { status })

export const errorBody = (code: string, message = code) => ({ error: { code, message, requestId: 'req_1' } })
