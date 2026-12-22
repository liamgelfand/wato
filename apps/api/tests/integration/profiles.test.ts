import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestApp, makeUser, uid, type TestApp, type TestUser } from '../helpers.js'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => {
  await t.close()
})

const call = (user: TestUser, method: 'GET' | 'PUT' | 'DELETE' | 'POST', url: string, payload?: unknown) =>
  t.app.inject({ method, url, headers: user.headers, ...(payload !== undefined && { payload: payload as object }) })

/** An open (no target, no group) challenge with one posted, ready clip by `author`. `ageMs` orders clips. */
async function postClip(author: TestUser, opts: { ageMs?: number; groupId?: string; status?: 'POSTED' | 'REMOVED' } = {}) {
  const giver = await makeUser(t)
  const dare = await t.db.dare.create({
    data: {
      giverId: giver.id,
      groupId: opts.groupId ?? null,
      title: `Open ${uid()}`,
      description: 'Do a fun thing on camera for ten seconds.',
      category: 'FUNNY',
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  })
  const postedAt = new Date(Date.now() - (opts.ageMs ?? 0))
  const attempt = await t.db.dareAttempt.create({
    data: { dareId: dare.id, userId: author.id, status: opts.status ?? 'POSTED', postedAt, createdAt: postedAt },
  })
  await t.db.clip.create({
    data: { attemptId: attempt.id, streamUid: `fake-${uid()}`, status: 'READY', uploadExpiresAt: new Date(), durationSec: 10, readyAt: postedAt },
  })
  return attempt.id
}

describe('follow / unfollow', () => {
  it('follows idempotently, updates counts and viewer state, and unfollows', async () => {
    const [me, them] = [await makeUser(t), await makeUser(t)]
    let res = await call(me, 'PUT', `/users/${them.username}/follow`)
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json()).toEqual({ isFollowing: true, followers: 1 })
    expect((await call(me, 'PUT', `/users/${them.username}/follow`)).json()).toEqual({ isFollowing: true, followers: 1 })

    let profile = (await call(me, 'GET', `/users/${them.username}`)).json()
    expect(profile).toMatchObject({ isFollowing: true, followsYou: false, isSelf: false, counts: { followers: 1, following: 0, posts: 0 } })
    const theirView = (await call(them, 'GET', `/users/${me.username}`)).json()
    expect(theirView).toMatchObject({ isFollowing: false, followsYou: true, counts: { followers: 0, following: 1 } })

    res = await call(me, 'DELETE', `/users/${them.username}/follow`)
    expect(res.json()).toEqual({ isFollowing: false, followers: 0 })
    expect((await call(me, 'DELETE', `/users/${them.username}/follow`)).statusCode).toBe(200)
    profile = (await call(me, 'GET', `/users/${them.username}`)).json()
    expect(profile.isFollowing).toBe(false)
  })

  it('cannot follow yourself, and own profile is flagged isSelf', async () => {
    const me = await makeUser(t)
    expect((await call(me, 'PUT', `/users/${me.username}/follow`)).statusCode).toBe(400)
    expect((await call(me, 'GET', `/users/${me.username}`)).json()).toMatchObject({ isSelf: true, isFollowing: false })
  })

  it('404s for blocked users in both directions and unknown users', async () => {
    const [me, them] = [await makeUser(t), await makeUser(t)]
    await t.db.block.create({ data: { blockerId: them.id, blockedId: me.id } })
    for (const [method, url] of [
      ['PUT', `/users/${them.username}/follow`],
      ['GET', `/users/${them.username}/followers`],
      ['GET', `/users/${them.username}/following`],
      ['GET', `/users/${them.username}/attempts`],
    ] as const) {
      expect((await call(me, method, url)).statusCode, url).toBe(404)
      const other = { ...them, headers: them.headers }
      expect((await call(other, method, url.replace(them.username, me.username))).statusCode, url).toBe(404)
    }
    expect((await call(me, 'GET', '/users/nobody_here_xyz/followers')).statusCode).toBe(404)
  })
})

describe('GET /users/:username/followers and /following', () => {
  it('paginates with a cursor, newest first, with the viewer follow state per row', async () => {
    const [viewer, target] = [await makeUser(t), await makeUser(t)]
    const fans = [await makeUser(t), await makeUser(t), await makeUser(t)]
    for (const [i, f] of fans.entries()) {
      await t.db.follow.create({ data: { followerId: f.id, followingId: target.id, createdAt: new Date(Date.now() - (fans.length - i) * 1000) } })
    }
    await t.db.follow.create({ data: { followerId: viewer.id, followingId: fans[0]!.id } })

    const p1 = (await call(viewer, 'GET', `/users/${target.username}/followers?limit=2`)).json()
    expect(p1.items.map((i: { user: { id: string } }) => i.user.id)).toEqual([fans[2]!.id, fans[1]!.id])
    expect(p1.nextCursor).toBeTruthy()
    const p2 = (await call(viewer, 'GET', `/users/${target.username}/followers?limit=2&cursor=${encodeURIComponent(p1.nextCursor)}`)).json()
    expect(p2.items.map((i: { user: { id: string } }) => i.user.id)).toEqual([fans[0]!.id])
    expect(p2.items[0]).toMatchObject({ isFollowing: true, isSelf: false })
    expect(p2.nextCursor).toBeNull()
    expect(p1.items[0].isFollowing).toBe(false)
    expect((await call(viewer, 'GET', `/users/${target.username}/followers?cursor=garbage`)).statusCode).toBe(400)

    const following = (await call(viewer, 'GET', `/users/${viewer.username}/following`)).json()
    expect(following.items).toHaveLength(1)
    expect(following.items[0].user.id).toBe(fans[0]!.id)
  })

  it('hides blocked users, deleted users and email from lists', async () => {
    const [viewer, target, blocked, gone, ok] = [await makeUser(t), await makeUser(t), await makeUser(t), await makeUser(t), await makeUser(t)]
    for (const f of [blocked, gone, ok]) await t.db.follow.create({ data: { followerId: f.id, followingId: target.id } })
    await t.db.block.create({ data: { blockerId: viewer.id, blockedId: blocked.id } })
    await t.db.user.update({ where: { id: gone.id }, data: { deletedAt: new Date() } })
    const res = await call(viewer, 'GET', `/users/${target.username}/followers`)
    expect(res.json().items.map((i: { user: { id: string } }) => i.user.id)).toEqual([ok.id])
    expect(res.body).not.toContain(ok.email)
    expect((await call(viewer, 'GET', `/users/${target.username}`)).json().counts.followers).toBe(1)
  })

  it('shows a private profile lists only to friends and the owner', async () => {
    const [stranger, friend, owner, fan] = [await makeUser(t), await makeUser(t), await makeUser(t, { isPrivate: true }), await makeUser(t)]
    await t.db.follow.create({ data: { followerId: fan.id, followingId: owner.id } })
    await t.db.friendship.create({ data: { requesterId: friend.id, addresseeId: owner.id, status: 'ACCEPTED' } })
    expect((await call(stranger, 'GET', `/users/${owner.username}/followers`)).json().items).toHaveLength(0)
    expect((await call(friend, 'GET', `/users/${owner.username}/followers`)).json().items).toHaveLength(1)
    expect((await call(owner, 'GET', `/users/${owner.username}/followers`)).json().items).toHaveLength(1)
  })
})

describe('GET /users/:username/attempts', () => {
  it('paginates posted clips newest first and counts them as posts', async () => {
    const [viewer, author] = [await makeUser(t), await makeUser(t)]
    const ids = [await postClip(author, { ageMs: 3000 }), await postClip(author, { ageMs: 2000 }), await postClip(author, { ageMs: 1000 })]
    const p1 = (await call(viewer, 'GET', `/users/${author.username}/attempts?limit=2`)).json()
    expect(p1.items.map((a: { id: string }) => a.id)).toEqual([ids[2], ids[1]])
    expect(p1.items[0].clip.playback).toBeTruthy()
    const p2 = (await call(viewer, 'GET', `/users/${author.username}/attempts?limit=2&cursor=${encodeURIComponent(p1.nextCursor)}`)).json()
    expect(p2.items.map((a: { id: string }) => a.id)).toEqual([ids[0]])
    expect(p2.nextCursor).toBeNull()
    expect((await call(viewer, 'GET', `/users/${author.username}`)).json().counts.posts).toBe(3)
  })

  it('hides removed clips, hidden clips and group clips the viewer is not in', async () => {
    const [viewer, author] = [await makeUser(t), await makeUser(t)]
    const visible = await postClip(author)
    await postClip(author, { status: 'REMOVED' })
    const hidden = await postClip(author)
    await t.db.dareAttempt.update({ where: { id: hidden }, data: { hiddenAt: new Date() } })
    const campus = await t.db.campus.findUniqueOrThrow({ where: { slug: 'uconn' } })
    const group = await t.db.group.create({ data: { name: `g${uid()}`, slug: `g-${uid()}`, privacy: 'PRIVATE', createdById: author.id, campusId: campus.id } })
    await postClip(author, { groupId: group.id })
    const res = (await call(viewer, 'GET', `/users/${author.username}/attempts`)).json()
    expect(res.items.map((a: { id: string }) => a.id)).toEqual([visible])
    expect((await call(viewer, 'GET', `/users/${author.username}`)).json().counts.posts).toBe(1)
  })

  it('returns nothing for a private profile unless friends or self', async () => {
    const [stranger, friend, owner] = [await makeUser(t), await makeUser(t), await makeUser(t, { isPrivate: true })]
    await postClip(owner)
    await t.db.friendship.create({ data: { requesterId: friend.id, addresseeId: owner.id, status: 'ACCEPTED' } })
    expect((await call(stranger, 'GET', `/users/${owner.username}/attempts`)).json().items).toHaveLength(0)
    expect((await call(stranger, 'GET', `/users/${owner.username}`)).json()).toMatchObject({ bio: null, campus: null, counts: { posts: 0 } })
    expect((await call(friend, 'GET', `/users/${owner.username}/attempts`)).json().items).toHaveLength(1)
    expect((await call(owner, 'GET', `/users/${owner.username}/attempts`)).json().items).toHaveLength(1)
  })

  it('never exposes downvote counts on profiles', async () => {
    const [viewer, author] = [await makeUser(t), await makeUser(t)]
    await postClip(author)
    const res = await call(viewer, 'GET', `/users/${author.username}/attempts`)
    expect(res.body.toLowerCase()).not.toContain('downvote')
  })
})
