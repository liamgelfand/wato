import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createApiClient } from '../api-v2/client'
import { createEndpoints } from '../api-v2/endpoints'
import { MemoryStorage, errorBody, fakeFetch, json, testUser, tokens } from '../test-helpers'
import { createAuthService } from './auth-service'
import type { SocialAuthProvider, SocialCredential } from './providers'
import { SessionManager } from './session'

function setup(...script: Parameters<typeof fakeFetch>) {
  const f = fakeFetch(...script)
  const bare = createEndpoints(createApiClient({ baseUrl: 'https://api.test', fetch: f.fetch }))
  const storage = new MemoryStorage()
  const session = new SessionManager({ storage, refreshCall: bare.auth.refresh })
  const api = createEndpoints(createApiClient({ baseUrl: 'https://api.test', fetch: f.fetch, tokens: session }))
  return { f, session, storage, service: createAuthService({ api, session, deviceName: 'Test device' }) }
}

const cred: SocialCredential = { idToken: 'provider-id-token-for-tests', nonce: 'nonce-for-tests-0123456789' }
const provider = (result: SocialCredential | null, id: 'apple' | 'google' = 'apple'): SocialAuthProvider => ({
  id,
  isAvailable: async () => true,
  signIn: async () => result,
})

describe('auth service', () => {
  it('logs in, adopts the session and sends the device name', async () => {
    const { f, session, service } = setup(json(200, tokens(1)))
    await service.login('ada@example.edu', 'a-valid-pass-1')
    assert.deepEqual(f.calls[0].body, { email: 'ada@example.edu', password: 'a-valid-pass-1', deviceName: 'Test device' })
    assert.equal(session.getState().status, 'signedIn')
    assert.equal(session.getAccessToken(), 'access-1')
  })

  it('registration does not create a session; verifying the code does', async () => {
    const { f, session, service } = setup(json(202, { status: 'verification_required' }), json(200, tokens(1)))
    await service.register({ email: 'ada@example.edu', username: 'ada', password: 'a-valid-pass-1', dateOfBirth: '2000-01-01' })
    assert.equal(session.getState().status, 'loading')
    await service.verifyEmail('ada@example.edu', '123456', 'a-valid-pass-1')
    assert.equal(f.calls[1].url, 'https://api.test/auth/verify-email')
    assert.equal(session.getState().status, 'signedIn')
  })

  it('social sign-in posts the credential to the provider route', async () => {
    const { f, session, service } = setup(json(200, tokens(1)))
    const res = await service.socialSignIn(provider({ ...cred, fullName: { givenName: 'Ada' } }, 'google'))
    assert.deepEqual(res, { status: 'signedIn' })
    assert.equal(f.calls[0].url, 'https://api.test/auth/google')
    assert.equal((f.calls[0].body as { nonce: string }).nonce, cred.nonce)
    assert.equal(session.getState().status, 'signedIn')
  })

  it('reports a cancelled provider sheet without calling the API', async () => {
    const { f, service } = setup()
    assert.deepEqual(await service.socialSignIn(provider(null)), { status: 'cancelled' })
    assert.equal(f.calls.length, 0)
  })

  it('asks for a date of birth on AGE_REQUIRED and retries with the same credential', async () => {
    const { f, session, service } = setup(json(400, errorBody('AGE_REQUIRED')), json(200, tokens(1)))
    let prompts = 0
    const p = provider(cred)
    const orig = p.signIn
    p.signIn = async () => (prompts++, orig())
    const res = await service.socialSignIn(p)
    assert.equal(res.status, 'needsDateOfBirth')
    assert.equal(session.getState().status, 'loading')
    if (res.status !== 'needsDateOfBirth') return
    assert.deepEqual(await res.complete('2000-01-01'), { status: 'signedIn' })
    assert.equal(prompts, 1)
    assert.equal((f.calls[1].body as { dateOfBirth: string }).dateOfBirth, '2000-01-01')
    assert.equal((f.calls[1].body as { idToken: string }).idToken, cred.idToken)
  })

  it('lets UNDERAGE from the server propagate', async () => {
    const { service } = setup(json(400, errorBody('AGE_REQUIRED')), json(403, errorBody('UNDERAGE')))
    const res = await service.socialSignIn(provider(cred))
    if (res.status !== 'needsDateOfBirth') return assert.fail('expected needsDateOfBirth')
    await assert.rejects(res.complete('2015-01-01'), { code: 'UNDERAGE' })
  })

  it('confirming age refreshes the cached profile', async () => {
    const { session, service } = setup(
      json(200, tokens(1, { ...testUser, ageConfirmed: false })),
      json(204, undefined),
      json(200, testUser),
    )
    await service.login('ada@example.edu', 'a-valid-pass-1')
    await service.confirmAge('2000-01-01')
    const state = session.getState()
    assert.equal(state.status === 'signedIn' && state.user.ageConfirmed, true)
  })

  it('deleting the account calls the API, then ends the session and wipes storage', async () => {
    const { f, session, storage, service } = setup(json(200, tokens(1)), json(204, undefined))
    await service.login('ada@example.edu', 'a-valid-pass-1')
    assert.ok(storage.value)
    await service.deleteAccount('123456', 'a-valid-pass-1')
    const del = f.calls[1]
    assert.equal(del.method, 'DELETE')
    assert.equal(del.url, 'https://api.test/users/me')
    assert.deepEqual(del.body, { code: '123456', password: 'a-valid-pass-1' })
    assert.equal(f.calls.length, 2, 'no logout call: the server session is already gone')
    assert.equal(session.getState().status, 'signedOut')
    assert.equal(session.getAccessToken(), null)
    assert.equal(storage.value, null)
  })

  it('keeps the session if deletion is rejected', async () => {
    const { session, storage, service } = setup(json(200, tokens(1)), json(400, errorBody('INVALID_CODE')))
    await service.login('ada@example.edu', 'a-valid-pass-1')
    await assert.rejects(service.deleteAccount('000000', 'a-valid-pass-1'), { code: 'INVALID_CODE' })
    assert.equal(session.getState().status, 'signedIn')
    assert.ok(storage.value)
  })

  it('omits the password for social-only accounts', async () => {
    const { f, service } = setup(json(200, tokens(1)), json(204, undefined))
    await service.login('ada@example.edu', 'a-valid-pass-1')
    await service.deleteAccount('123456')
    assert.deepEqual(f.calls[1].body, { code: '123456' })
  })
})
