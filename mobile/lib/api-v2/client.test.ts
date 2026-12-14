import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { friendPageSchema, healthResponseSchema } from '@wato/contracts'
import { createApiClient, type TokenSource } from './client'
import { ApiError, describeError, fieldErrors } from './errors'
import { empty, errorBody, fakeFetch, json } from '../test-helpers'

const base = 'https://api.test'

function tokenSource(initial: string | null, onRefresh: (stale: string | null) => Promise<string | null>) {
  let current = initial
  const src: TokenSource = {
    getAccessToken: () => current,
    refresh: async (stale) => {
      current = await onRefresh(stale)
      return current
    },
  }
  return src
}

describe('api client', () => {
  it('builds the query string, skipping empty values, and sends the bearer token', async () => {
    const f = fakeFetch(json(200, { items: [], nextCursor: null }))
    const api = createApiClient({ baseUrl: `${base}/`, fetch: f.fetch, tokens: tokenSource('at-1', async () => null) })
    const page = await api.get('/friends', {
      query: { limit: 30, cursor: undefined, q: '' },
      schema: friendPageSchema,
    })
    assert.deepEqual(page, { items: [], nextCursor: null })
    assert.equal(f.calls[0].url, `${base}/friends?limit=30`)
    assert.equal(f.calls[0].headers.Authorization, 'Bearer at-1')
  })

  it('sends JSON bodies without auth when auth is false', async () => {
    const f = fakeFetch(json(200, { status: 'ok', uptime: 1, timestamp: '2025-01-01T00:00:00.000Z' }))
    const api = createApiClient({ baseUrl: base, fetch: f.fetch, tokens: tokenSource('at-1', async () => null) })
    await api.post('/x', { body: { a: 1 }, auth: false, schema: healthResponseSchema })
    assert.equal(f.calls[0].headers.Authorization, undefined)
    assert.equal(f.calls[0].headers['Content-Type'], 'application/json')
    assert.deepEqual(f.calls[0].body, { a: 1 })
  })

  it('resolves undefined on 204', async () => {
    const f = fakeFetch(empty())
    const api = createApiClient({ baseUrl: base, fetch: f.fetch })
    assert.equal(await api.delete('/friends/1'), undefined)
  })

  it('turns API error bodies into ApiError with code, request id and details', async () => {
    const body = {
      error: { ...errorBody('VALIDATION_ERROR', 'Bad input').error, details: [{ path: 'email', message: 'Invalid' }] },
    }
    const f = fakeFetch(json(400, body))
    const api = createApiClient({ baseUrl: base, fetch: f.fetch })
    const err = await api.post('/auth/register', { body: {}, auth: false }).catch((e) => e)
    assert.ok(err instanceof ApiError)
    assert.equal(err.status, 400)
    assert.equal(err.code, 'VALIDATION_ERROR')
    assert.equal(err.requestId, 'req_1')
    assert.deepEqual(fieldErrors(err), { email: 'Invalid' })
  })

  it('maps non-JSON failures and carries Retry-After on 429', async () => {
    const f = fakeFetch(() => new Response('<html>', { status: 429, headers: { 'retry-after': '42' } }))
    const api = createApiClient({ baseUrl: base, fetch: f.fetch })
    const err = (await api.get('/x', { auth: false }).catch((e) => e)) as ApiError
    assert.equal(err.code, 'RATE_LIMITED')
    assert.equal(err.retryAfter, 42)
    assert.match(describeError(err), /42s/)
  })

  it('rejects responses that violate the contract', async () => {
    const f = fakeFetch(json(200, { items: 'nope' }))
    const api = createApiClient({ baseUrl: base, fetch: f.fetch })
    const err = (await api.get('/friends', { schema: friendPageSchema, auth: false }).catch((e) => e)) as ApiError
    assert.equal(err.code, 'BAD_RESPONSE')
  })

  it('reports transport failures as NETWORK_ERROR', async () => {
    const api = createApiClient({
      baseUrl: base,
      fetch: (async () => {
        throw new TypeError('fail')
      }) as typeof fetch,
    })
    const err = (await api.get('/x', { auth: false }).catch((e) => e)) as ApiError
    assert.equal(err.code, 'NETWORK_ERROR')
    assert.equal(err.isNetwork, true)
    assert.match(describeError(err), /connection/)
  })

  it('on 401 refreshes once and retries with the new token', async () => {
    const f = fakeFetch(json(401, errorBody('UNAUTHORIZED')), json(204, undefined))
    const seen: Array<string | null> = []
    const api = createApiClient({
      baseUrl: base,
      fetch: f.fetch,
      tokens: tokenSource('at-old', async (stale) => {
        seen.push(stale)
        return 'at-new'
      }),
    })
    await api.post('/friends/requests/1/decline')
    assert.deepEqual(seen, ['at-old'])
    assert.equal(f.calls[1].headers.Authorization, 'Bearer at-new')
  })

  it('does not loop: a second 401 after refresh is surfaced', async () => {
    const f = fakeFetch(json(401, errorBody('UNAUTHORIZED')), json(401, errorBody('UNAUTHORIZED')))
    const api = createApiClient({ baseUrl: base, fetch: f.fetch, tokens: tokenSource('at-1', async () => 'at-2') })
    const err = (await api.get('/users/me').catch((e) => e)) as ApiError
    assert.equal(err.status, 401)
    assert.equal(f.calls.length, 2)
  })

  it('surfaces the 401 when the session is gone, and skips refresh for auth:false', async () => {
    let refreshes = 0
    const tokens = tokenSource('at-1', async () => {
      refreshes++
      return null
    })
    const f = fakeFetch(json(401, errorBody('UNAUTHORIZED')), json(401, errorBody('INVALID_CREDENTIALS')))
    const api = createApiClient({ baseUrl: base, fetch: f.fetch, tokens })
    assert.equal(((await api.get('/users/me').catch((e) => e)) as ApiError).status, 401)
    assert.equal(refreshes, 1)
    await api.post('/auth/login', { body: {}, auth: false }).catch(() => {})
    assert.equal(refreshes, 1)
  })

  it('refreshes before the first call when a restored session has no access token', async () => {
    const f = fakeFetch(json(204, undefined))
    const api = createApiClient({ baseUrl: base, fetch: f.fetch, tokens: tokenSource(null, async () => 'at-fresh') })
    await api.post('/auth/logout')
    assert.equal(f.calls.length, 1)
    assert.equal(f.calls[0].headers.Authorization, 'Bearer at-fresh')
  })
})
