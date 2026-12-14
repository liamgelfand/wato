import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ApiError } from '../api-v2/errors'
import type { TokenResponse } from '../api-v2/endpoints'
import { MemoryStorage, testUser, tokens } from '../test-helpers'
import { parseStoredSession, SessionManager } from './session'

const stored = (n: number) => ({ refreshToken: `refresh-${n}`, user: testUser })
const rejected = () => new ApiError({ status: 401, code: 'UNAUTHORIZED', message: 'no' })

function setup(opts: { initial?: ReturnType<typeof stored> | null; refresh?: (t: string) => Promise<TokenResponse> } = {}) {
  const storage = new MemoryStorage(opts.initial === undefined ? stored(1) : opts.initial)
  const used: string[] = []
  let n = 1
  const manager = new SessionManager({
    storage,
    refreshCall: async (t) => {
      used.push(t)
      if (opts.refresh) return opts.refresh(t)
      return tokens(++n)
    },
    logoutCall: async () => {
      used.push('logout')
    },
  })
  return { storage, manager, used }
}

describe('ending a session locally', () => {
  it('endSession clears secure storage and memory, runs the cleanup hook and signs out, without calling the server', async () => {
    const storage = new MemoryStorage(stored(1))
    const calls: string[] = []
    const manager = new SessionManager({
      storage,
      refreshCall: async () => tokens(2),
      logoutCall: async () => void calls.push('logout'),
      onSessionEnded: async () => void calls.push('cleanup'),
    })
    await manager.bootstrap()
    await manager.adopt(tokens(3))
    await manager.endSession()
    assert.deepEqual(calls, ['cleanup'])
    assert.equal(storage.value, null)
    assert.equal(manager.getAccessToken(), null)
    assert.equal(manager.getState().status, 'signedOut')
  })

  it('an in-flight refresh cannot resurrect a session that ended meanwhile', async () => {
    const storage = new MemoryStorage(stored(1))
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const manager = new SessionManager({
      storage,
      refreshCall: async () => {
        await gate
        return tokens(2)
      },
    })
    await manager.bootstrap()
    const pending = manager.refresh(null)
    await manager.endSession()
    release()
    assert.equal(await pending, null)
    assert.equal(manager.getState().status, 'signedOut')
    assert.equal(storage.value, null)
  })

  it('a stale refresh rejected after a new sign-in does not wipe the new session', async () => {
    const storage = new MemoryStorage(stored(1))
    let reject!: (e: unknown) => void
    const stale = new Promise<TokenResponse>((_, r) => (reject = r))
    const manager = new SessionManager({ storage, refreshCall: () => stale })
    await manager.bootstrap()
    const pending = manager.refresh(null)
    await manager.endSession()
    await manager.adopt(tokens(7))
    reject(new ApiError({ status: 401, code: 'UNAUTHORIZED', message: 'revoked' }))
    assert.equal(await pending, null)
    assert.equal(manager.getState().status, 'signedIn')
    assert.equal(manager.getAccessToken(), 'access-7')
    assert.equal(storage.value?.refreshToken, 'refresh-7')
  })

  it('a failing cleanup hook does not keep the user signed in', async () => {
    const manager = new SessionManager({
      storage: new MemoryStorage(stored(1)),
      refreshCall: async () => tokens(2),
      onSessionEnded: async () => {
        throw new Error('push service down')
      },
    })
    await manager.bootstrap()
    await manager.endSession()
    assert.equal(manager.getState().status, 'signedOut')
  })
})

describe('refresh edge cases', () => {
  const fail = (status: number) => new ApiError({ status, code: status === 0 ? 'NETWORK_ERROR' : 'X', message: 'x' })
  const deferred = () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    return { gate, release }
  }

  it('a transient failure shared by concurrent callers rejects them all and keeps the session intact', async () => {
    const storage = new MemoryStorage(stored(1))
    let calls = 0
    const manager = new SessionManager({
      storage,
      refreshCall: async () => {
        calls++
        throw fail(0)
      },
    })
    await manager.bootstrap()
    const results = await Promise.allSettled([manager.refresh(null), manager.refresh(null)])
    assert.deepEqual(results.map((r) => r.status), ['rejected', 'rejected'])
    assert.equal(calls, 1)
    assert.equal(manager.getState().status, 'signedIn')
    assert.equal(storage.value?.refreshToken, 'refresh-1')
  })

  it('408 is transient too', async () => {
    const manager = new SessionManager({
      storage: new MemoryStorage(stored(1)),
      refreshCall: async () => {
        throw fail(408)
      },
    })
    await manager.bootstrap()
    await assert.rejects(manager.refresh(null))
    assert.equal(manager.getState().status, 'signedIn')
  })

  it('a refresh result arriving after sign-out is discarded and nothing is persisted', async () => {
    const storage = new MemoryStorage(stored(1))
    const { gate, release } = deferred()
    const manager = new SessionManager({
      storage,
      refreshCall: async () => {
        await gate
        return tokens(2)
      },
      logoutCall: async () => {},
    })
    await manager.bootstrap()
    await manager.adopt(tokens(1))
    const pending = manager.refresh('access-1')
    await manager.signOut()
    release()
    assert.equal(await pending, null)
    assert.equal(manager.getState().status, 'signedOut')
    assert.equal(manager.getAccessToken(), null)
    assert.equal(storage.value, null)
  })

  it('a refresh result arriving after a new sign-in does not overwrite it', async () => {
    const storage = new MemoryStorage(stored(1))
    const { gate, release } = deferred()
    const manager = new SessionManager({
      storage,
      refreshCall: async () => {
        await gate
        return tokens(2)
      },
    })
    await manager.bootstrap()
    const pending = manager.refresh(null)
    await manager.adopt(tokens(9))
    release()
    assert.equal(await pending, null)
    assert.equal(manager.getAccessToken(), 'access-9')
    assert.equal(storage.value?.refreshToken, 'refresh-9')
  })

  it('updateUser queued behind a rotation stores the rotated refresh token, not the consumed one', async () => {
    const storage = new MemoryStorage(stored(1))
    const realSave = storage.save.bind(storage)
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let first = true
    storage.save = async (s) => {
      if (first) {
        first = false
        await gate
      }
      await realSave(s)
    }
    const manager = new SessionManager({ storage, refreshCall: async () => tokens(2) })
    await manager.bootstrap()
    const rotation = manager.refresh(null)
    await new Promise((r) => setImmediate(r)) // rotation's save is pending
    const update = manager.updateUser({ ...testUser, bio: 'new bio' })
    release()
    await Promise.all([rotation, update])
    assert.equal(storage.value?.refreshToken, 'refresh-2')
    assert.equal(storage.value?.user.bio, 'new bio')
    const state = manager.getState()
    assert.equal(state.status === 'signedIn' && state.user.bio, 'new bio')
  })

  it('a slow storage save cannot land after sign-out and leave a refresh token behind', async () => {
    const storage = new MemoryStorage(stored(1))
    const realSave = storage.save.bind(storage)
    const { gate, release } = deferred()
    storage.save = async (s) => {
      await gate
      await realSave(s)
    }
    const manager = new SessionManager({ storage, refreshCall: async () => tokens(2) })
    await manager.bootstrap()
    const pending = manager.refresh(null)
    await new Promise((r) => setImmediate(r))
    const ended = manager.endSession()
    release()
    await ended
    assert.equal(await pending, null)
    assert.equal(storage.value, null)
    assert.equal(manager.getState().status, 'signedOut')
  })

  it('refresh after the session was replaced does not join the stale in-flight rotation', async () => {
    const { gate, release } = deferred()
    const manager = new SessionManager({
      storage: new MemoryStorage(stored(1)),
      refreshCall: async () => {
        await gate
        return tokens(2)
      },
    })
    await manager.bootstrap()
    const stale = manager.refresh(null)
    await manager.endSession()
    await manager.adopt(tokens(7))
    release()
    await stale
    assert.equal(await manager.refresh('old-access'), 'access-7')
  })
})

describe('session manager', () => {
  it('is signed out when nothing is stored, signed in (offline) when a session is', async () => {
    const a = setup({ initial: null })
    assert.equal(a.manager.getState().status, 'loading')
    await a.manager.bootstrap()
    assert.equal(a.manager.getState().status, 'signedOut')

    const b = setup()
    await b.manager.bootstrap()
    assert.equal(b.manager.getState().status, 'signedIn')
    assert.equal(b.manager.getAccessToken(), null)
    assert.equal(b.used.length, 0)
  })

  it('rotates the refresh token and persists the new one before returning the access token', async () => {
    const { manager, storage, used } = setup()
    await manager.bootstrap()
    const at = await manager.refresh(null)
    assert.equal(at, 'access-2')
    assert.deepEqual(used, ['refresh-1'])
    assert.equal(storage.value?.refreshToken, 'refresh-2')
    await manager.refresh('access-2')
    assert.deepEqual(used, ['refresh-1', 'refresh-2'])
  })

  it('shares one rotation between concurrent callers (reuse would revoke the family)', async () => {
    const { manager, used } = setup()
    await manager.bootstrap()
    const results = await Promise.all([manager.refresh(null), manager.refresh(null), manager.refresh(null)])
    assert.deepEqual(results, ['access-2', 'access-2', 'access-2'])
    assert.equal(used.length, 1)
  })

  it('does not rotate again for a caller whose failed token was already replaced', async () => {
    const { manager, used } = setup()
    await manager.bootstrap()
    await manager.refresh(null)
    assert.equal(await manager.refresh('stale-token'), 'access-2')
    assert.equal(used.length, 1)
  })

  it('wipes the session when the server rejects the refresh token', async () => {
    const { manager, storage } = setup({ refresh: async () => Promise.reject(rejected()) })
    await manager.bootstrap()
    assert.equal(await manager.refresh(null), null)
    assert.equal(manager.getState().status, 'signedOut')
    assert.equal(storage.value, null)
  })

  it('keeps the session on network errors, 5xx and 429, and lets the error through', async () => {
    for (const status of [0, 503, 429]) {
      const { manager, storage } = setup({
        refresh: async () => Promise.reject(new ApiError({ status, code: 'X', message: 'x' })),
      })
      await manager.bootstrap()
      await assert.rejects(manager.refresh(null))
      assert.equal(manager.getState().status, 'signedIn')
      assert.equal(storage.value?.refreshToken, 'refresh-1')
    }
  })

  it('allows a retry after a failed rotation', async () => {
    let fail = true
    const { manager } = setup({
      refresh: async () => {
        if (fail) throw new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'x' })
        return tokens(9)
      },
    })
    await manager.bootstrap()
    await assert.rejects(manager.refresh(null))
    fail = false
    assert.equal(await manager.refresh(null), 'access-9')
  })

  it('adopt stores tokens and notifies subscribers; signOut revokes remotely and clears everything', async () => {
    const { manager, storage, used } = setup({ initial: null })
    await manager.bootstrap()
    let notified = 0
    manager.subscribe(() => notified++)
    await manager.adopt(tokens(5))
    assert.equal(manager.getState().status, 'signedIn')
    assert.equal(storage.value?.refreshToken, 'refresh-5')
    await manager.signOut()
    assert.deepEqual(used, ['logout'])
    assert.equal(manager.getState().status, 'signedOut')
    assert.equal(manager.getAccessToken(), null)
    assert.equal(storage.value, null)
    assert.equal(notified, 2)
  })

  it('revokes server-side on sign-out after a cold start (no access token yet)', async () => {
    const { manager, storage, used } = setup()
    await manager.bootstrap()
    assert.equal(manager.getAccessToken(), null)
    await manager.signOut()
    assert.deepEqual(used, ['refresh-1', 'logout'])
    assert.equal(manager.getState().status, 'signedOut')
    assert.equal(storage.value, null)
  })

  it('signs out locally even if the remote logout fails', async () => {
    const storage = new MemoryStorage(stored(1))
    const manager = new SessionManager({
      storage,
      refreshCall: async () => tokens(2),
      logoutCall: async () => {
        throw new Error('offline')
      },
    })
    await manager.bootstrap()
    await manager.adopt(tokens(2))
    await manager.signOut()
    assert.equal(manager.getState().status, 'signedOut')
    assert.equal(storage.value, null)
  })

  it('treats an unreadable stored session as signed out', async () => {
    const storage = new MemoryStorage()
    storage.load = async () => {
      throw new Error('keychain locked')
    }
    const manager = new SessionManager({ storage, refreshCall: async () => tokens(2) })
    await manager.bootstrap()
    assert.equal(manager.getState().status, 'signedOut')
  })

  it('parses only well-formed stored sessions', () => {
    assert.deepEqual(parseStoredSession(JSON.stringify(stored(1))), stored(1))
    assert.equal(parseStoredSession('not json'), null)
    assert.equal(parseStoredSession(JSON.stringify({ refreshToken: 'x' })), null)
    assert.equal(parseStoredSession(JSON.stringify({ refreshToken: '', user: testUser })), null)
  })
})
