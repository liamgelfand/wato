import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestApp, makeUser, uid, type TestApp, type TestUser } from '../helpers.js'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => {
  await t.close()
})

const call = (user: TestUser | null, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  t.app.inject({ method, url, headers: user ? user.headers : {}, ...(payload !== undefined && { payload: payload as object }) })

describe('GET/PATCH /users/me', () => {
  it('returns and updates the profile with validation', async () => {
    const me = await makeUser(t)
    expect((await call(me, 'GET', '/users/me')).json()).toMatchObject({ id: me.id, email: me.email, campus: { slug: 'uconn' } })

    const name = `renamed_${uid()}`
    const res = await call(me, 'PATCH', '/users/me', { username: name, displayName: 'Sam', bio: 'hi', isPrivate: true })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json()).toMatchObject({ username: name, displayName: 'Sam', bio: 'hi', isPrivate: true })

    for (const bad of [{ username: 'a' }, { bio: 'x'.repeat(281) }, { role: 'ADMIN' }, { avatarUrl: 'https://evil.example/x.png' }, { email: 'x@y.co' }]) {
      expect((await call(me, 'PATCH', '/users/me', bad)).statusCode, JSON.stringify(bad)).toBe(400)
    }
  })

  it('cannot take a username that is in use (case-insensitive) or reserved', async () => {
    const [a, b] = [await makeUser(t), await makeUser(t)]
    expect((await call(a, 'PATCH', '/users/me', { username: b.username.toUpperCase() })).statusCode).toBe(409)
    expect((await call(a, 'PATCH', '/users/me', { username: 'admin' })).statusCode).toBe(409)
  })

  it('checks username availability', async () => {
    const me = await makeUser(t)
    const other = await makeUser(t)
    expect((await call(me, 'GET', `/users/username-available?username=${other.username}`)).json()).toEqual({ available: false })
    expect((await call(me, 'GET', `/users/username-available?username=${me.username}`)).json()).toEqual({ available: true })
    expect((await call(me, 'GET', `/users/username-available?username=free_${uid()}`)).json()).toEqual({ available: true })
    expect((await call(me, 'GET', '/users/username-available?username=admin')).json()).toEqual({ available: false })
    expect((await call(me, 'GET', '/users/username-available?username=a!')).statusCode).toBe(400)
    expect((await call(null, 'GET', `/users/username-available?username=free_${uid()}`)).statusCode).toBe(401)
  })

  it('answers the avatar upload stub with 501', async () => {
    const me = await makeUser(t)
    expect((await call(me, 'POST', '/users/me/avatar/upload-url')).statusCode).toBe(501)
  })
})

describe('GET /users/:username', () => {
  it('never exposes email or other private fields', async () => {
    const [viewer, target] = [await makeUser(t), await makeUser(t, { name: 'Target' })]
    const res = await call(viewer, 'GET', `/users/${target.username}`)
    expect(res.statusCode).toBe(200)
    expect(Object.keys(res.json()).sort()).toEqual(['avatarUrl', 'bio', 'campus', 'counts', 'displayName', 'followsYou', 'friendship', 'id', 'isFollowing', 'isPrivate', 'isSelf', 'streak', 'username'])
    expect(res.body).not.toContain(target.email)
  })

  it('hides details of private profiles from non-friends but not from friends', async () => {
    const [viewer, target] = [await makeUser(t), await makeUser(t, { isPrivate: true })]
    await t.db.user.update({ where: { id: target.id }, data: { bio: 'secret bio' } })
    const hidden = (await call(viewer, 'GET', `/users/${target.username}`)).json()
    expect(hidden).toMatchObject({ isPrivate: true, bio: null, campus: null, friendship: 'NONE' })
    await t.db.friendship.create({ data: { requesterId: viewer.id, addresseeId: target.id, status: 'ACCEPTED' } })
    expect((await call(viewer, 'GET', `/users/${target.username}`)).json()).toMatchObject({ bio: 'secret bio', friendship: 'FRIENDS' })
  })

  it('returns an identical 404 for missing, deleted and blocked users', async () => {
    const [viewer, blockedByMe, blocksMe, deleted] = [await makeUser(t), await makeUser(t), await makeUser(t), await makeUser(t)]
    await t.db.block.create({ data: { blockerId: viewer.id, blockedId: blockedByMe.id } })
    await t.db.block.create({ data: { blockerId: blocksMe.id, blockedId: viewer.id } })
    await t.db.user.update({ where: { id: deleted.id }, data: { deletedAt: new Date() } })
    const responses = await Promise.all(
      [`nobody_${uid()}`, blockedByMe.username, blocksMe.username, deleted.username].map((u) => call(viewer, 'GET', `/users/${u}`)),
    )
    for (const res of responses) {
      expect(res.statusCode).toBe(404)
      expect(res.json().error).toMatchObject({ code: 'NOT_FOUND', message: 'User not found' })
    }
  })

  it('requires authentication and a well-formed username', async () => {
    const me = await makeUser(t)
    expect((await call(null, 'GET', `/users/${me.username}`)).statusCode).toBe(401)
    expect((await call(me, 'GET', '/users/a%20b')).statusCode).toBe(400)
  })
})

describe('friends', () => {
  it('runs the full lifecycle: send, list, accept, list friends, remove', async () => {
    const [a, b] = [await makeUser(t), await makeUser(t)]
    const sent = await call(a, 'POST', '/friends/requests', { username: b.username })
    expect(sent.statusCode, sent.body).toBe(201)
    expect(sent.json()).toMatchObject({ status: 'PENDING', direction: 'OUTGOING', user: { id: b.id } })

    const incoming = await call(b, 'GET', '/friends/requests')
    expect(incoming.json().items).toHaveLength(1)
    expect(incoming.json().items[0]).toMatchObject({ direction: 'INCOMING', user: { id: a.id } })
    expect((await call(a, 'GET', '/friends/requests?direction=outgoing')).json().items).toHaveLength(1)
    expect((await call(a, 'GET', '/friends/requests')).json().items).toHaveLength(0)

    const id = sent.json().id as string
    const accepted = await call(b, 'POST', `/friends/requests/${id}/accept`)
    expect(accepted.statusCode, accepted.body).toBe(200)
    expect((await call(a, 'GET', '/friends')).json().items[0]).toMatchObject({ friendshipId: id, user: { id: b.id } })
    expect((await call(b, 'GET', '/friends')).json().items[0]).toMatchObject({ user: { id: a.id } })
    expect((await call(a, 'GET', `/users/${b.username}`)).json().friendship).toBe('FRIENDS')

    expect((await call(a, 'POST', '/friends/requests', { username: b.username })).statusCode).toBe(409)
    expect((await call(a, 'DELETE', `/friends/${id}`)).statusCode).toBe(204)
    expect((await call(a, 'GET', '/friends')).json().items).toHaveLength(0)
    expect((await call(a, 'DELETE', `/friends/${id}`)).statusCode).toBe(404)
  })

  it('is idempotent for repeated requests, auto-accepts crossed requests, and cancels', async () => {
    const [a, b, c] = [await makeUser(t), await makeUser(t), await makeUser(t)]
    await call(a, 'POST', '/friends/requests', { username: b.username })
    await call(a, 'POST', '/friends/requests', { username: b.username })
    expect(await t.db.friendship.count({ where: { requesterId: a.id, addresseeId: b.id } })).toBe(1)

    const crossed = await call(b, 'POST', '/friends/requests', { username: a.username })
    expect(crossed.statusCode).toBe(201)
    expect(crossed.json().status).toBe('ACCEPTED')
    expect(await t.db.friendship.count({ where: { OR: [{ requesterId: a.id }, { requesterId: b.id }] } })).toBe(1)

    const sent = await call(a, 'POST', '/friends/requests', { username: c.username })
    expect((await call(a, 'DELETE', `/friends/requests/${sent.json().id}`)).statusCode).toBe(204)
    expect(await t.db.friendship.count({ where: { requesterId: a.id, addresseeId: c.id } })).toBe(0)
  })

  it('declines silently: the sender sees no change and cannot re-open it', async () => {
    const [a, b] = [await makeUser(t), await makeUser(t)]
    const sent = await call(a, 'POST', '/friends/requests', { username: b.username })
    expect((await call(b, 'POST', `/friends/requests/${sent.json().id}/decline`)).statusCode).toBe(204)
    const again = await call(a, 'POST', '/friends/requests', { username: b.username })
    expect(again.statusCode).toBe(201)
    expect(again.json().status).toBe('PENDING')
    expect((await call(b, 'GET', '/friends/requests')).json().items).toHaveLength(0)
    // The decliner can still reach out themselves; the old declined row is replaced.
    expect((await call(b, 'POST', '/friends/requests', { username: a.username })).statusCode).toBe(201)
  })

  it('IDOR: only the addressee can accept/decline, only the sender can cancel, only parties can remove', async () => {
    const [a, b, attacker] = [await makeUser(t), await makeUser(t), await makeUser(t)]
    const req = (await call(a, 'POST', '/friends/requests', { username: b.username })).json()
    for (const [user, method, url] of [
      [attacker, 'POST', `/friends/requests/${req.id}/accept`],
      [attacker, 'POST', `/friends/requests/${req.id}/decline`],
      [attacker, 'DELETE', `/friends/requests/${req.id}`],
      [a, 'POST', `/friends/requests/${req.id}/accept`], // the sender cannot accept their own request
      [b, 'DELETE', `/friends/requests/${req.id}`], // the addressee cannot cancel
    ] as const) {
      const res = await call(user, method, url)
      expect(res.statusCode, `${method} ${url}`).toBe(404)
    }
    expect((await t.db.friendship.findUniqueOrThrow({ where: { id: req.id } })).status).toBe('PENDING')

    await call(b, 'POST', `/friends/requests/${req.id}/accept`)
    expect((await call(attacker, 'DELETE', `/friends/${req.id}`)).statusCode).toBe(404)
    expect(await t.db.friendship.count({ where: { id: req.id } })).toBe(1)
    expect((await call(null, 'POST', `/friends/requests/${req.id}/accept`)).statusCode).toBe(401)
  })

  it('treats unknown, self and blocked targets without leaking which is which', async () => {
    const [a, blocker, blocked] = [await makeUser(t), await makeUser(t), await makeUser(t)]
    await t.db.block.create({ data: { blockerId: blocker.id, blockedId: a.id } })
    await t.db.block.create({ data: { blockerId: a.id, blockedId: blocked.id } })
    const unknown = await call(a, 'POST', '/friends/requests', { username: `ghost_${uid()}` })
    const byBlocker = await call(a, 'POST', '/friends/requests', { username: blocker.username })
    const toBlocked = await call(a, 'POST', '/friends/requests', { username: blocked.username })
    for (const res of [unknown, byBlocker, toBlocked]) {
      expect(res.statusCode).toBe(404)
      expect(res.json().error.message).toBe('User not found')
    }
    expect((await call(a, 'POST', '/friends/requests', { username: a.username })).statusCode).toBe(400)
    expect(await t.db.friendship.count({ where: { requesterId: a.id } })).toBe(0)
  })

  it('searches by username prefix, excluding self, blocked users and deleted users, and treating _ and % literally', async () => {
    const tag = uid()
    const me = await makeUser(t)
    const [x1, x2, blocked, deleted] = await Promise.all(['x1', 'x2', 'bl', 'dl'].map(async (s) => {
      const u = await makeUser(t)
      return t.db.user.update({ where: { id: u.id }, data: { username: `find${tag}_${s}` } })
    }))
    await t.db.block.create({ data: { blockerId: me.id, blockedId: blocked?.id as string } })
    await t.db.user.update({ where: { id: deleted?.id as string }, data: { deletedAt: new Date() } })

    const res = await call(me, 'GET', `/friends/search?q=FIND${tag}`)
    expect(res.statusCode).toBe(200)
    const names = (res.json().items as { username: string }[]).map((i) => i.username).sort()
    expect(names).toEqual([x1?.username, x2?.username].sort())
    expect(res.body).not.toContain('email')

    expect((await call(me, 'GET', '/friends/search?q=%25%25')).json().items).toHaveLength(0)
    expect((await call(me, 'GET', '/friends/search?q=_ind')).json().items).toHaveLength(0)
    expect((await call(me, 'GET', '/friends/search?q=a')).statusCode).toBe(400)
    expect((await call(me, 'GET', '/friends/search?q=ab&limit=500')).statusCode).toBe(400)
  })

  it('paginates with a hard maximum page size', async () => {
    const me = await makeUser(t)
    const friends = await Promise.all(Array.from({ length: 5 }, () => makeUser(t)))
    await t.db.friendship.createMany({ data: friends.map((f) => ({ requesterId: me.id, addresseeId: f.id, status: 'ACCEPTED' as const })) })
    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const res = await call(me, 'GET', `/friends?limit=2${cursor ? `&cursor=${cursor}` : ''}`)
      expect(res.statusCode).toBe(200)
      seen.push(...res.json().items.map((i: { user: { id: string } }) => i.user.id))
      cursor = res.json().nextCursor
      pages++
    } while (cursor)
    expect(pages).toBe(3)
    expect(new Set(seen).size).toBe(5)
    expect((await call(me, 'GET', '/friends?limit=51')).statusCode).toBe(400)
    expect((await call(me, 'GET', '/friends?limit=0')).statusCode).toBe(400)
  })
})

describe('blocks', () => {
  it('blocking removes friendships and pending requests and hides both users from each other everywhere', async () => {
    const [a, b, c] = [await makeUser(t), await makeUser(t), await makeUser(t)]
    await t.db.friendship.create({ data: { requesterId: a.id, addresseeId: b.id, status: 'ACCEPTED' } })
    await t.db.friendship.create({ data: { requesterId: c.id, addresseeId: a.id } })

    const blocked = await call(a, 'POST', '/blocks', { userId: b.id })
    expect(blocked.statusCode, blocked.body).toBe(201)
    await call(a, 'POST', '/blocks', { userId: c.id })
    expect(await t.db.friendship.count({ where: { OR: [{ requesterId: a.id }, { addresseeId: a.id }] } })).toBe(0)

    // Both directions: hidden profile, search, and no requests.
    expect((await call(b, 'GET', `/users/${a.username}`)).statusCode).toBe(404)
    expect((await call(a, 'GET', `/users/${b.username}`)).statusCode).toBe(404)
    expect((await call(b, 'POST', '/friends/requests', { username: a.username })).statusCode).toBe(404)
    expect((await call(b, 'GET', `/friends/search?q=${a.username}`)).json().items).toHaveLength(0)

    const list = await call(a, 'GET', '/blocks')
    expect(list.json().items.map((i: { user: { id: string } }) => i.user.id).sort()).toEqual([b.id, c.id].sort())
    // The blocked user's own list does not reveal that they are blocked.
    expect((await call(b, 'GET', '/blocks')).json().items).toHaveLength(0)

    expect((await call(a, 'DELETE', `/blocks/${b.id}`)).statusCode).toBe(204)
    expect((await call(a, 'DELETE', `/blocks/${b.id}`)).statusCode).toBe(204) // idempotent
    expect((await call(b, 'GET', `/users/${a.username}`)).statusCode).toBe(200)
  })

  it('validates targets and cannot block yourself', async () => {
    const a = await makeUser(t)
    expect((await call(a, 'POST', '/blocks', { userId: a.id })).statusCode).toBe(400)
    expect((await call(a, 'POST', '/blocks', { userId: 'does-not-exist' })).statusCode).toBe(404)
    expect((await call(a, 'POST', '/blocks', {})).statusCode).toBe(400)
    expect((await call(null, 'GET', '/blocks')).statusCode).toBe(401)
  })

  it('blocks accepting an already-pending request from a user you later blocked', async () => {
    const [a, b] = [await makeUser(t), await makeUser(t)]
    const req = (await call(a, 'POST', '/friends/requests', { username: b.username })).json()
    await t.db.block.create({ data: { blockerId: b.id, blockedId: a.id } })
    expect((await call(b, 'POST', `/friends/requests/${req.id}/accept`)).statusCode).toBe(404)
  })
})
