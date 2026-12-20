import type { AddressInfo } from 'node:net'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import {
  commentSchema,
  messageSchema,
  reactionSummarySchema,
  realtimeServerEventSchema,
  threadSchema,
  type RealtimeServerEvent,
} from '@wato/contracts'
import { AccessTokens } from '../../src/services/access-token.js'
import { createTestApp, makeUser, randomIp, uid, type TestApp, type TestUser } from '../helpers.js'

let t: TestApp
let wsUrl: string
beforeAll(async () => {
  t = await createTestApp()
  await t.app.listen({ port: 0, host: '127.0.0.1' })
  wsUrl = `ws://127.0.0.1:${(t.app.server.address() as AddressInfo).port}/realtime`
})
afterAll(async () => {
  await t.close()
})

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
const call = (user: TestUser | null, method: Method, url: string, payload?: unknown) =>
  t.app.inject({ method, url, headers: user ? user.headers : {}, ...(payload !== undefined && { payload: payload as object }) })

const befriend = (a: TestUser, b: TestUser) => t.db.friendship.create({ data: { requesterId: a.id, addresseeId: b.id, status: 'ACCEPTED' } })
const block = (blocker: TestUser, blocked: TestUser) => t.db.block.create({ data: { blockerId: blocker.id, blockedId: blocked.id } })
const staff = async () => {
  const u = await makeUser(t)
  await t.db.user.update({ where: { id: u.id }, data: { role: 'MODERATOR' } })
  return u
}

async function makeGroup(owner: TestUser, members: TestUser[] = []) {
  const campus = await t.db.campus.findUniqueOrThrow({ where: { slug: 'uconn' } })
  const group = await t.db.group.create({
    data: {
      name: `Crew ${uid()}`,
      slug: `crew-${uid()}`,
      campusId: campus.id,
      createdById: owner.id,
      members: { create: [owner, ...members].map((u, i) => ({ userId: u.id, role: i === 0 ? 'OWNER' : 'MEMBER' })) },
    },
  })
  return group.id
}

/** A posted group clip: everyone in the group may see it. */
async function seedClip(author: TestUser, groupId: string) {
  const dare = await t.db.dare.create({
    data: {
      giverId: author.id,
      groupId,
      title: 'Sing the menu',
      description: 'Sing a dining hall menu like an opera star.',
      category: 'FUNNY',
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  })
  const attempt = await t.db.dareAttempt.create({ data: { dareId: dare.id, userId: author.id, status: 'POSTED', postedAt: new Date() } })
  await t.db.clip.create({ data: { attemptId: attempt.id, streamUid: `fake-${uid()}`, status: 'READY', uploadExpiresAt: new Date(), durationSec: 10, readyAt: new Date() } })
  return attempt.id
}

/** A clip, a group with its members, and the author. */
async function scene(memberCount = 2) {
  const author = await makeUser(t)
  const members = await Promise.all(Array.from({ length: memberCount }, () => makeUser(t)))
  const groupId = await makeGroup(author, members)
  return { author, members, clipId: await seedClip(author, groupId), groupId }
}

const comment = (u: TestUser, clipId: string, body = 'nice one') => call(u, 'POST', `/attempts/${clipId}/comments`, { body })

describe('reactions', () => {
  it('sets, replaces and removes one reaction per person, counting each', async () => {
    const { author, members, clipId } = await scene()
    const [a, b] = members as [TestUser, TestUser]
    const first = await call(a, 'PUT', `/attempts/${clipId}/reaction`, { type: 'FIRE' })
    expect(first.statusCode).toBe(200)
    expect(reactionSummarySchema.parse(first.json())).toEqual({ counts: { FIRE: 1, DEAD: 0, WOW: 0, W: 0 }, mine: 'FIRE' })
    await call(b, 'PUT', `/attempts/${clipId}/reaction`, { type: 'FIRE' })
    const swapped = (await call(a, 'PUT', `/attempts/${clipId}/reaction`, { type: 'DEAD' })).json()
    expect(swapped).toEqual({ counts: { FIRE: 1, DEAD: 1, WOW: 0, W: 0 }, mine: 'DEAD' })
    expect((await call(author, 'GET', `/attempts/${clipId}/reactions`)).json()).toEqual({ counts: { FIRE: 1, DEAD: 1, WOW: 0, W: 0 }, mine: null })
    const removed = (await call(a, 'DELETE', `/attempts/${clipId}/reaction`)).json()
    expect(removed).toEqual({ counts: { FIRE: 1, DEAD: 0, WOW: 0, W: 0 }, mine: null })
    expect((await call(a, 'DELETE', `/attempts/${clipId}/reaction`)).statusCode).toBe(200) // idempotent
  })

  it('has no downvote: unknown reaction types are rejected', async () => {
    const { members, clipId } = await scene(1)
    for (const type of ['DOWN', 'DISLIKE', 'fire', '']) {
      expect((await call(members[0] as TestUser, 'PUT', `/attempts/${clipId}/reaction`, { type })).statusCode).toBe(400)
    }
  })

  it('answers 401 without a token and 404 to people who cannot see the clip', async () => {
    const { author, members, clipId } = await scene(1)
    const stranger = await makeUser(t)
    await t.db.block.create({ data: { blockerId: stranger.id, blockedId: author.id } }) // blocked either way, so the clip is not visible
    expect((await call(null, 'GET', `/attempts/${clipId}/reactions`)).statusCode).toBe(401)
    for (const [method, url, payload] of [
      ['GET', `/attempts/${clipId}/reactions`, undefined],
      ['PUT', `/attempts/${clipId}/reaction`, { type: 'FIRE' }],
      ['DELETE', `/attempts/${clipId}/reaction`, undefined],
      ['PUT', `/attempts/nope-${uid()}/reaction`, { type: 'FIRE' }],
    ] as const) {
      expect((await call(stranger, method, url, payload)).statusCode, `${method} ${url}`).toBe(404)
    }
    expect((await call(members[0] as TestUser, 'GET', `/attempts/${clipId}/reactions`)).statusCode).toBe(200)
  })

  it('returns the uniform 404 for hidden clips, hidden dares and unposted attempts', async () => {
    const { members, clipId } = await scene(1)
    const viewer = members[0] as TestUser
    await t.db.dareAttempt.update({ where: { id: clipId }, data: { hiddenAt: new Date() } })
    expect((await call(viewer, 'PUT', `/attempts/${clipId}/reaction`, { type: 'FIRE' })).statusCode).toBe(404)
    expect((await call(viewer, 'GET', `/attempts/${clipId}/comments`)).statusCode).toBe(404)
    expect((await comment(viewer, clipId)).statusCode).toBe(404)
    await t.db.dareAttempt.update({ where: { id: clipId }, data: { hiddenAt: null, postedAt: null } })
    expect((await call(viewer, 'GET', `/attempts/${clipId}/reactions`)).statusCode).toBe(404)
  })

  it('hides a blocked author’s clip and leaves blocked people out of the counts', async () => {
    const { author, members, clipId } = await scene(3)
    const [a, b, c] = members as [TestUser, TestUser, TestUser]
    await call(b, 'PUT', `/attempts/${clipId}/reaction`, { type: 'W' })
    await call(c, 'PUT', `/attempts/${clipId}/reaction`, { type: 'W' })
    await block(a, b)
    expect((await call(a, 'GET', `/attempts/${clipId}/reactions`)).json().counts.W).toBe(1)
    expect((await call(b, 'GET', `/attempts/${clipId}/reactions`)).json().counts.W).toBe(2) // own + c's, not a's
    expect((await call(c, 'GET', `/attempts/${clipId}/reactions`)).json().counts.W).toBe(2)
    await block(a, author)
    expect((await call(a, 'PUT', `/attempts/${clipId}/reaction`, { type: 'FIRE' })).statusCode).toBe(404)
    expect((await call(author, 'GET', `/attempts/${clipId}/reactions`)).statusCode).toBe(200)
  })

  it('refuses suspended accounts and rate limits reaction spam', async () => {
    const { members, clipId } = await scene(2)
    const [a, b] = members as [TestUser, TestUser]
    await t.db.user.update({ where: { id: a.id }, data: { suspendedUntil: new Date(Date.now() + 86_400_000) } })
    const res = await call(a, 'PUT', `/attempts/${clipId}/reaction`, { type: 'FIRE' })
    expect([res.statusCode, res.json().error.code]).toEqual([403, 'ACCOUNT_SUSPENDED'])
    const codes: number[] = []
    for (let i = 0; i < 22; i++) codes.push((await call(b, 'PUT', `/attempts/${clipId}/reaction`, { type: i % 2 ? 'FIRE' : 'W' })).statusCode)
    expect(codes.slice(0, 20).every((c) => c === 200)).toBe(true) // 20 per minute per clip
    expect(codes[20]).toBe(429)
  })
})

describe('comments', () => {
  it('posts and lists comments newest first with cursor pagination', async () => {
    const { members, clipId } = await scene(1)
    const a = members[0] as TestUser
    const created = await comment(a, clipId, '  first!  ')
    expect(created.statusCode).toBe(201)
    expect(commentSchema.parse(created.json())).toMatchObject({ body: 'first!', attemptId: clipId, author: { id: a.id } })
    expect(created.body).not.toContain('@')
    await comment(a, clipId, 'second')
    await comment(a, clipId, 'third')
    const page1 = (await call(a, 'GET', `/attempts/${clipId}/comments?limit=2`)).json()
    expect(page1.items.map((c: { body: string }) => c.body)).toEqual(['third', 'second'])
    const page2 = (await call(a, 'GET', `/attempts/${clipId}/comments?limit=2&cursor=${page1.nextCursor}`)).json()
    expect(page2.items.map((c: { body: string }) => c.body)).toEqual(['first!'])
    expect(page2.nextCursor).toBeNull()
  })

  it('validates and length-limits input', async () => {
    const { members, clipId } = await scene(2)
    const a = members[0] as TestUser
    for (const body of ['', '   ', 'x'.repeat(281), 'bad\u0000char', 'bell\u0007', 5, null, undefined]) {
      expect((await call(a, 'POST', `/attempts/${clipId}/comments`, { body })).statusCode, JSON.stringify(body)).toBe(400)
    }
    expect((await call(a, 'POST', `/attempts/${clipId}/comments`, {})).statusCode).toBe(400)
    // Rejected sends count against the rate limit too, so the valid ones come from a fresh sender.
    const b = members[1] as TestUser
    expect((await comment(b, clipId, 'x'.repeat(280))).statusCode).toBe(201)
    expect((await comment(b, clipId, 'two\nlines')).statusCode).toBe(201)
  })

  it('authorizes: people blocked from the author get 404, anonymous gets 401', async () => {
    const { author, clipId } = await scene(1)
    const stranger = await makeUser(t)
    await t.db.block.create({ data: { blockerId: stranger.id, blockedId: author.id } }) // blocked either way, so the clip is not visible
    expect((await call(null, 'GET', `/attempts/${clipId}/comments`)).statusCode).toBe(401)
    expect((await call(stranger, 'GET', `/attempts/${clipId}/comments`)).statusCode).toBe(404)
    expect((await comment(stranger, clipId)).statusCode).toBe(404)
  })

  it('hides comments between blocked users and from people who muted the author', async () => {
    const { members, clipId } = await scene(3)
    const [a, b, c] = members as [TestUser, TestUser, TestUser]
    await comment(a, clipId, 'from a')
    await comment(b, clipId, 'from b')
    await comment(c, clipId, 'from c')
    const bodies = async (u: TestUser) => ((await call(u, 'GET', `/attempts/${clipId}/comments`)).json().items as { body: string }[]).map((i) => i.body).sort()
    expect(await bodies(c)).toEqual(['from a', 'from b', 'from c'])
    await block(a, b)
    expect(await bodies(a)).toEqual(['from a', 'from c'])
    expect(await bodies(b)).toEqual(['from b', 'from c'])
    await t.db.mute.create({ data: { muterId: c.id, mutedId: a.id } })
    expect(await bodies(c)).toEqual(['from b', 'from c'])
  })

  it('lets authors and the clip owner delete, and nobody else', async () => {
    const { author, members, clipId } = await scene(2)
    const [a, b] = members as [TestUser, TestUser]
    const mine = (await comment(a, clipId, 'mine')).json().id as string
    const other = (await comment(a, clipId, 'other')).json().id as string
    expect((await call(b, 'DELETE', `/comments/${mine}`)).statusCode).toBe(404)
    expect((await call(null, 'DELETE', `/comments/${mine}`)).statusCode).toBe(401)
    expect((await call(a, 'DELETE', `/comments/${mine}`)).statusCode).toBe(204)
    expect((await call(a, 'DELETE', `/comments/${mine}`)).statusCode).toBe(404)
    expect((await call(author, 'DELETE', `/comments/${other}`)).statusCode).toBe(204)
    expect((await call(b, 'GET', `/attempts/${clipId}/comments`)).json().items).toEqual([])
  })

  it('refuses blocklisted text, posts review text with an automated report, and refuses suspended accounts', async () => {
    const { members, clipId } = await scene(2)
    const [a, b] = members as [TestUser, TestUser]
    const blocked = await comment(a, clipId, 'kys')
    expect([blocked.statusCode, blocked.json().error.code]).toEqual([422, 'CONTENT_BLOCKED'])
    const flagged = await comment(a, clipId, 'i will find you')
    expect(flagged.statusCode).toBe(201)
    expect(await t.db.safetyReport.count({ where: { targetType: 'COMMENT', targetId: flagged.json().id, reporterId: null } })).toBe(1)
    await t.db.user.update({ where: { id: b.id }, data: { suspendedUntil: new Date(Date.now() + 86_400_000) } })
    expect((await comment(b, clipId)).json().error.code).toBe('ACCOUNT_SUSPENDED')
  })

  it('rate limits sends per user and per clip', async () => {
    const { members, clipId } = await scene(1)
    const a = members[0] as TestUser
    const codes: number[] = []
    for (let i = 0; i < 11; i++) codes.push((await comment(a, clipId, `c${i}`)).statusCode)
    expect(codes.slice(0, 8).every((c) => c === 201)).toBe(true)
    expect(codes[8]).toBe(429) // 8 per minute per clip
  })

  it('applies the per-user cap across clips', async () => {
    const owner = await makeUser(t)
    const poster = await makeUser(t)
    const groupId = await makeGroup(owner, [poster])
    const clips = await Promise.all([1, 2, 3].map(() => seedClip(owner, groupId)))
    const codes: number[] = []
    for (let i = 0; i < 12; i++) codes.push((await comment(poster, clips[i % 3] as string, `m${i}`)).statusCode)
    expect(codes.slice(0, 10).every((c) => c === 201)).toBe(true)
    expect(codes.slice(10)).toEqual([429, 429])
  })
})

describe('reporting and moderation of comments', () => {
  it('reports a visible comment once, never your own, never one you cannot see', async () => {
    const { author, members, clipId } = await scene(2)
    const [a, b] = members as [TestUser, TestUser]
    const stranger = await makeUser(t)
    await t.db.block.create({ data: { blockerId: stranger.id, blockedId: author.id } }) // blocked either way, so the clip is not visible
    const id = (await comment(a, clipId, 'rude')).json().id as string
    const report = (u: TestUser) => call(u, 'POST', '/reports', { targetType: 'COMMENT', targetId: id, reason: 'HARASSMENT' })
    expect((await report(a)).statusCode).toBe(400)
    expect((await report(stranger)).statusCode).toBe(404)
    expect((await report(b)).statusCode).toBe(201)
    expect((await report(b)).statusCode).toBe(409)
    expect(await t.db.safetyReport.findFirstOrThrow({ where: { targetId: id }, select: { ownerId: true } })).toEqual({ ownerId: a.id })
  })

  it('auto-hides at the threshold, shows the text to moderators, and restores', async () => {
    const { members, clipId } = await scene(5)
    const [author, ...reporters] = members as [TestUser, ...TestUser[]]
    const id = (await comment(author, clipId, 'awful words')).json().id as string
    for (const r of reporters.slice(0, 3)) {
      expect((await call(r, 'POST', '/reports', { targetType: 'COMMENT', targetId: id, reason: 'HARASSMENT' })).statusCode).toBe(201)
    }
    expect((await call(reporters[3] as TestUser, 'GET', `/attempts/${clipId}/comments`)).json().items).toEqual([])
    const mod = await staff()
    const queue = (await call(mod, 'GET', '/moderation/reports?targetType=COMMENT')).json()
    const row = queue.items.find((i: { targetId: string }) => i.targetId === id)
    expect(row).toMatchObject({ targetHidden: true, preview: 'awful words', targetReportCount: 3 })
    const restore = await call(mod, 'POST', '/moderation/restorations', { targetType: 'COMMENT', targetId: id })
    expect(restore.statusCode).toBe(204)
    expect(((await call(reporters[3] as TestUser, 'GET', `/attempts/${clipId}/comments`)).json().items as unknown[]).length).toBe(1)
  })

  it('takedown with a strike holds the comment until the strike is overturned on appeal', async () => {
    const { members, clipId } = await scene(2)
    const [a, b] = members as [TestUser, TestUser]
    const id = (await comment(a, clipId, 'bad')).json().id as string
    const mod = await staff()
    const res = await call(mod, 'POST', '/moderation/takedowns', { targetType: 'COMMENT', targetId: id, reason: 'HARASSMENT', strike: true })
    expect([res.statusCode, res.json().hidden, res.json().strikeIssued]).toEqual([200, true, true])
    expect((await call(b, 'GET', `/attempts/${clipId}/comments`)).json().items).toEqual([])
    const strike = (await call(a, 'GET', '/safety/status')).json().strikes[0] as { id: string }
    const appeal = await call(a, 'POST', '/appeals', { strikeId: strike.id, message: 'that was a joke' })
    expect(appeal.statusCode).toBe(201)
    const resolved = await call(mod, 'POST', `/moderation/appeals/${appeal.json().id}/resolve`, { decision: 'OVERTURN' })
    expect(resolved.statusCode).toBe(204)
    expect(((await call(b, 'GET', `/attempts/${clipId}/comments`)).json().items as unknown[]).length).toBe(1)
  })
})

describe('direct messages', () => {
  async function friends() {
    const [a, b] = await Promise.all([makeUser(t), makeUser(t)])
    await befriend(a, b)
    return { a, b }
  }
  const open = (u: TestUser, other: TestUser) => call(u, 'POST', '/dm/threads', { userId: other.id })
  const send = (u: TestUser, threadId: string, body = 'hey') => call(u, 'POST', `/dm/threads/${threadId}/messages`, { body })

  it('opens one thread per pair, from either side, only between friends', async () => {
    const { a, b } = await friends()
    const first = await open(a, b)
    expect(first.statusCode).toBe(200)
    const thread = threadSchema.parse(first.json())
    expect(thread).toMatchObject({ other: { id: b.id }, lastMessage: null, unreadCount: 0 })
    expect((await open(b, a)).json().id).toBe(thread.id)
    expect((await open(a, b)).json().id).toBe(thread.id)
    const stranger = await makeUser(t)
    expect((await open(a, stranger)).statusCode).toBe(404)
    expect((await call(a, 'POST', '/dm/threads', { userId: a.id })).statusCode).toBe(400)
    expect((await call(a, 'POST', '/dm/threads', { userId: 'missing' })).statusCode).toBe(404)
    expect((await call(a, 'POST', '/dm/threads', {})).statusCode).toBe(400)
    expect((await call(null, 'POST', '/dm/threads', { userId: b.id })).statusCode).toBe(401)
  })

  it('sends, lists, tracks unread counts and read markers', async () => {
    const { a, b } = await friends()
    const id = (await open(a, b)).json().id as string
    expect((await call(a, 'GET', '/dm/threads')).json().items).toEqual([]) // empty threads stay out of the inbox
    const sent = await send(a, id, '  hello there ')
    expect(sent.statusCode).toBe(201)
    expect(messageSchema.parse(sent.json())).toMatchObject({ body: 'hello there', senderId: a.id, threadId: id })
    await send(a, id, 'second')
    const inbox = (await call(b, 'GET', '/dm/threads')).json().items as { id: string; unreadCount: number; lastMessage: { body: string }; other: { id: string } }[]
    expect(inbox.map((i) => [i.id, i.unreadCount, i.lastMessage.body, i.other.id])).toEqual([[id, 2, 'second', a.id]])
    expect(((await call(a, 'GET', '/dm/threads')).json().items[0] as { unreadCount: number }).unreadCount).toBe(0) // your own sends are read
    expect((await call(b, 'POST', `/dm/threads/${id}/read`)).statusCode).toBe(204)
    expect((await call(b, 'GET', `/dm/threads/${id}`)).json().unreadCount).toBe(0)
    const msgs = (await call(b, 'GET', `/dm/threads/${id}/messages?limit=1`)).json()
    expect(msgs.items.map((m: { body: string }) => m.body)).toEqual(['second'])
    const more = (await call(b, 'GET', `/dm/threads/${id}/messages?limit=1&cursor=${msgs.nextCursor}`)).json()
    expect(more.items.map((m: { body: string }) => m.body)).toEqual(['hello there'])
  })

  it('lets only the two participants read, send or mark a thread', async () => {
    const { a, b } = await friends()
    const outsider = await makeUser(t)
    await befriend(a, outsider)
    await befriend(b, outsider)
    const id = (await open(a, b)).json().id as string
    await send(a, id, 'private')
    for (const [method, url, payload] of [
      ['GET', `/dm/threads/${id}`, undefined],
      ['GET', `/dm/threads/${id}/messages`, undefined],
      ['POST', `/dm/threads/${id}/messages`, { body: 'hi' }],
      ['POST', `/dm/threads/${id}/read`, undefined],
    ] as const) {
      expect((await call(outsider, method, url, payload)).statusCode, `${method} ${url}`).toBe(404)
      expect((await call(null, method, url, payload)).statusCode, `anon ${method} ${url}`).toBe(401)
    }
    expect(((await call(outsider, 'GET', '/dm/threads')).json().items as unknown[]).length).toBe(0)
  })

  it('validates and length-limits message bodies', async () => {
    const { a, b } = await friends()
    const id = (await open(a, b)).json().id as string
    for (const body of ['', '  ', 'x'.repeat(1001), 'nul\u0000', 7, null]) {
      expect((await call(a, 'POST', `/dm/threads/${id}/messages`, { body })).statusCode, JSON.stringify(body)).toBe(400)
    }
    expect((await send(a, id, 'x'.repeat(1000))).statusCode).toBe(201)
    const blocked = await send(a, id, 'send nudes')
    expect([blocked.statusCode, blocked.json().error.code]).toEqual([422, 'CONTENT_BLOCKED'])
  })

  it('hides the whole conversation from both sides once either blocks, and refuses sends', async () => {
    const { a, b } = await friends()
    const id = (await open(a, b)).json().id as string
    await send(b, id, 'before the block')
    await block(a, b)
    for (const u of [a, b]) {
      expect((await call(u, 'GET', `/dm/threads/${id}`)).statusCode).toBe(404)
      expect((await call(u, 'GET', `/dm/threads/${id}/messages`)).statusCode).toBe(404)
      expect((await send(u, id)).statusCode).toBe(404)
      expect(((await call(u, 'GET', '/dm/threads')).json().items as unknown[]).length).toBe(0)
      expect((await call(u, 'POST', '/dm/threads', { userId: u === a ? b.id : a.id })).statusCode).toBe(404)
    }
  })

  it('refuses sends after an unfriend but keeps history readable', async () => {
    const { a, b } = await friends()
    const id = (await open(a, b)).json().id as string
    await send(a, id, 'still here')
    await t.db.friendship.deleteMany({ where: { OR: [{ requesterId: a.id }, { addresseeId: a.id }] } })
    const res = await send(b, id)
    expect([res.statusCode, res.json().error.code]).toEqual([403, 'NOT_FRIENDS'])
    expect(((await call(b, 'GET', `/dm/threads/${id}/messages`)).json().items as unknown[]).length).toBe(1)
  })

  it('rate limits sends per thread and per user, and refuses suspended senders', async () => {
    const { a, b } = await friends()
    const id = (await open(a, b)).json().id as string
    const codes: number[] = []
    for (let i = 0; i < 22; i++) codes.push((await send(a, id, `m${i}`)).statusCode)
    expect(codes.slice(0, 20).every((c) => c === 201)).toBe(true)
    expect(codes.slice(20)).toEqual([429, 429])
    await t.db.user.update({ where: { id: b.id }, data: { suspendedUntil: new Date(Date.now() + 86_400_000) } })
    expect((await send(b, id)).json().error.code).toBe('ACCOUNT_SUSPENDED')

    const { a: c, b: d } = await friends()
    const ids = await Promise.all(Array.from({ length: 4 }, async () => {
      const x = await makeUser(t)
      await befriend(c, x)
      return (await open(c, x)).json().id as string
    }))
    void d
    const perUser: number[] = []
    for (let i = 0; i < 32; i++) perUser.push((await send(c, ids[i % 4] as string, `u${i}`)).statusCode)
    expect(perUser.slice(0, 30).every((s) => s === 201)).toBe(true) // 30 per minute per user
    expect(perUser.slice(30)).toEqual([429, 429])
  })

  it('reports a message from the other person, shows moderators the text, and takedown hides it', async () => {
    const { a, b } = await friends()
    const outsider = await makeUser(t)
    const id = (await open(a, b)).json().id as string
    const msgId = (await send(a, id, 'you are trash')).json().id as string
    const report = (u: TestUser) => call(u, 'POST', '/reports', { targetType: 'MESSAGE', targetId: msgId, reason: 'HARASSMENT' })
    expect((await report(a)).statusCode).toBe(400)
    expect((await report(outsider)).statusCode).toBe(404)
    expect((await report(b)).statusCode).toBe(201)
    expect((await report(b)).statusCode).toBe(409)
    const mod = await staff()
    const queue = (await call(mod, 'GET', '/moderation/reports?targetType=MESSAGE')).json()
    expect(queue.items.find((i: { targetId: string }) => i.targetId === msgId)).toMatchObject({ preview: 'you are trash', owner: { id: a.id } })
    const res = await call(mod, 'POST', `/moderation/reports/${(await t.db.safetyReport.findFirstOrThrow({ where: { targetId: msgId } })).id}/resolve`, { action: 'HIDE' })
    expect([res.statusCode, res.json().hidden]).toEqual([200, true])
    expect((await call(b, 'GET', `/dm/threads/${id}/messages`)).json().items).toEqual([])
    expect((await call(b, 'GET', '/dm/threads')).json().items).toEqual([]) // a thread with only held messages leaves the inbox
    expect((await report(b)).statusCode).toBe(404) // held content is a uniform 404
  })

  it('still lets you report someone you blocked, but not someone who blocked you', async () => {
    const { a, b } = await friends()
    const id = (await open(a, b)).json().id as string
    const msgId = (await send(a, id, 'one')).json().id as string
    const msg2 = (await send(a, id, 'two')).json().id as string
    await block(b, a) // b blocks a: b may still report a's earlier messages
    expect((await call(b, 'POST', '/reports', { targetType: 'MESSAGE', targetId: msgId, reason: 'SPAM' })).statusCode).toBe(201)
    const { a: c, b: d } = await friends()
    const cid = (await open(c, d)).json().id as string
    const m = (await send(d, cid, 'hello')).json().id as string
    await block(d, c) // c was blocked by the sender: not visible to c any more
    expect((await call(c, 'POST', '/reports', { targetType: 'MESSAGE', targetId: m, reason: 'SPAM' })).statusCode).toBe(404)
    void msg2
  })
})

// ---------------------------------------------------------------------------------------------------------

class Sock {
  readonly events: RealtimeServerEvent[] = []
  private readonly taken = new Set<number>()
  readonly closed: Promise<number>

  private constructor(readonly ws: WebSocket) {
    ws.on('message', (data) => this.events.push(realtimeServerEventSchema.parse(JSON.parse(data.toString()))))
    this.closed = new Promise((resolve) => ws.on('close', (code) => resolve(code)))
  }

  static open(headers: Record<string, string> = { 'x-forwarded-for': randomIp() }): Promise<Sock> {
    const ws = new WebSocket(wsUrl, { headers })
    const sock = new Sock(ws)
    return new Promise((resolve, reject) => {
      ws.once('open', () => resolve(sock))
      ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)))
      ws.once('error', reject)
    })
  }

  static async authed(user: TestUser): Promise<Sock> {
    const sock = await Sock.open()
    sock.send({ type: 'auth', token: user.token })
    await sock.next('ready')
    return sock
  }

  send(msg: unknown) {
    this.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg))
  }

  async next<T extends RealtimeServerEvent['type']>(type: T, match: (e: Extract<RealtimeServerEvent, { type: T }>) => boolean = () => true) {
    const deadline = Date.now() + 4000
    while (Date.now() < deadline) {
      const i = this.events.findIndex((e, idx) => !this.taken.has(idx) && e.type === type && match(e as never))
      if (i >= 0) {
        this.taken.add(i)
        return this.events[i] as Extract<RealtimeServerEvent, { type: T }>
      }
      await new Promise((r) => setTimeout(r, 15))
    }
    throw new Error(`timed out waiting for ${type}; got ${JSON.stringify(this.events)}`)
  }

  async subscribe(attemptId: string) {
    this.send({ type: 'subscribe', attemptId })
    await this.next('subscribed', (e) => e.attemptId === attemptId)
  }

  /** A flush marker: the server handles messages in order, so once this returns, earlier sends were processed. */
  async barrier() {
    this.send({ type: 'unsubscribe', attemptId: `barrier-${randomUUID()}` })
    await this.next('unsubscribed')
  }

  close() {
    this.ws.close()
  }
}

describe('realtime auth', () => {
  it('closes with 4401 when the first message is not a valid auth message', async () => {
    const sock = await Sock.open()
    sock.send({ type: 'subscribe', attemptId: 'x' })
    expect(await sock.closed).toBe(4401)
    const garbage = await Sock.open()
    garbage.send('not json')
    expect(await garbage.closed).toBe(4401)
  })

  it('closes with 4401 for missing, malformed, foreign, expired-session and revoked tokens', async () => {
    const user = await makeUser(t)
    const tokens = [
      '',
      'abc.def.ghi',
      await new AccessTokens({ ...t.env, JWT_ACCESS_SECRET: 'another-secret-another-secret-another-secret' }).sign({ userId: user.id, sessionId: user.sessionId }),
      await new AccessTokens(t.env).sign({ userId: user.id, sessionId: randomUUID() }), // no such session
    ]
    for (const token of tokens) {
      const sock = await Sock.open()
      sock.send({ type: 'auth', token })
      expect(await sock.closed, token.slice(0, 12)).toBe(4401)
    }
    const revoked = await makeUser(t)
    await t.db.mobileRefreshToken.updateMany({ where: { userId: revoked.id }, data: { revokedAt: new Date() } })
    const sock = await Sock.open()
    sock.send({ type: 'auth', token: revoked.token })
    expect(await sock.closed).toBe(4401)
  })

  it('closes with 4403 for banned and unconfirmed-age accounts', async () => {
    const banned = await makeUser(t)
    await t.db.user.update({ where: { id: banned.id }, data: { bannedAt: new Date() } })
    const minor = await makeUser(t, { adult: false })
    for (const u of [banned, minor]) {
      const sock = await Sock.open()
      sock.send({ type: 'auth', token: u.token })
      expect(await sock.closed).toBe(4403)
    }
  })

  it('does not take the token from the URL or headers', async () => {
    const user = await makeUser(t)
    const ws = new WebSocket(`${wsUrl}?token=${user.token}`, { headers: { ...user.headers, 'x-forwarded-for': randomIp() } })
    const closed = new Promise<number>((resolve) => ws.on('close', (code) => resolve(code)))
    await new Promise((r) => ws.once('open', r))
    ws.send(JSON.stringify({ type: 'subscribe', attemptId: 'x' }))
    expect(await closed).toBe(4401)
  })

  it('refuses other paths, oversized frames and connection floods', async () => {
    await expect(new Promise((_, reject) => {
      const ws = new WebSocket(wsUrl.replace('/realtime', '/other'), { headers: { 'x-forwarded-for': randomIp() } })
      ws.on('error', reject)
      ws.on('open', () => reject(new Error('should not open')))
    })).rejects.toBeTruthy()

    const user = await makeUser(t)
    const sock = await Sock.authed(user)
    sock.send(JSON.stringify({ type: 'auth', token: 'x'.repeat(5000) }))
    expect(await sock.closed).toBe(1009)

    const ip = randomIp()
    const results: string[] = []
    for (let i = 0; i < 62; i++) {
      try {
        const s = await Sock.open({ 'x-forwarded-for': ip })
        s.close()
        results.push('ok')
      } catch (err) {
        results.push((err as Error).message)
      }
    }
    expect(results.slice(0, 60).every((r) => r === 'ok')).toBe(true)
    expect(results[60]).toBe('HTTP 429')
  })

  it('closes a flooding socket with 4429', async () => {
    const sock = await Sock.authed(await makeUser(t))
    for (let i = 0; i < 60; i++) sock.send({ type: 'unsubscribe', attemptId: 'x' })
    expect(await sock.closed).toBe(4429)
  })
})

describe('realtime delivery', () => {
  it('delivers live comments and reactions to subscribers who can see the clip', async () => {
    const { members, clipId } = await scene(2)
    const [a, b] = members as [TestUser, TestUser]
    const sa = await Sock.authed(a)
    const sb = await Sock.authed(b)
    await sa.subscribe(clipId)
    await sb.subscribe(clipId)
    const posted = (await comment(a, clipId, 'live one')).json()
    for (const s of [sa, sb]) {
      const ev = await s.next('comment.created')
      expect(ev.comment).toEqual(posted)
    }
    await call(b, 'PUT', `/attempts/${clipId}/reaction`, { type: 'WOW' })
    expect((await sa.next('reaction')).reaction).toBe('WOW')
    await call(b, 'DELETE', `/attempts/${clipId}/reaction`)
    expect((await sa.next('reaction', (e) => e.reaction === null)).attemptId).toBe(clipId)
    await call(a, 'DELETE', `/comments/${posted.id}`)
    expect((await sb.next('comment.removed')).commentId).toBe(posted.id)
    sa.close()
    sb.close()
  })

  it('refuses subscriptions to clips the viewer cannot see, with a uniform error', async () => {
    const { author, clipId } = await scene(1)
    const stranger = await makeUser(t)
    await t.db.block.create({ data: { blockerId: stranger.id, blockedId: author.id } }) // blocked either way, so the clip is not visible
    const sock = await Sock.authed(stranger)
    sock.send({ type: 'subscribe', attemptId: clipId })
    expect((await sock.next('error')).code).toBe('NOT_FOUND')
    sock.send({ type: 'subscribe', attemptId: 'does-not-exist' })
    expect((await sock.next('error', (e) => e.attemptId === 'does-not-exist')).code).toBe('NOT_FOUND')
    sock.send({ type: 'bogus' })
    expect((await sock.next('error', (e) => e.code === 'BAD_MESSAGE')).code).toBe('BAD_MESSAGE')
    await sock.barrier()
    expect(sock.events.filter((e) => e.type === 'comment.created')).toEqual([])
    sock.close()
  })

  it('never sends comments or reactions between blocked users, or comments from muted ones', async () => {
    const { members, clipId } = await scene(4)
    const [a, b, c, d] = members as [TestUser, TestUser, TestUser, TestUser]
    await block(a, b)
    await t.db.mute.create({ data: { muterId: d.id, mutedId: a.id } })
    const [sa, sb, sc, sd] = await Promise.all([a, b, c, d].map((u) => Sock.authed(u)))
    for (const s of [sa, sb, sc, sd] as Sock[]) await s.subscribe(clipId)
    await comment(a, clipId, 'from a')
    await call(a, 'PUT', `/attempts/${clipId}/reaction`, { type: 'FIRE' })
    await comment(c, clipId, 'marker from c')
    for (const s of [sa, sb, sc, sd] as Sock[]) await s.next('comment.created', (e) => e.comment.body === 'marker from c')
    const seen = (s: Sock) => s.events.filter((e) => e.type === 'comment.created').map((e) => (e as { comment: { body: string } }).comment.body)
    expect(seen(sa as Sock)).toEqual(['from a', 'marker from c'])
    expect(seen(sb as Sock)).toEqual(['marker from c']) // blocked by a: not delivered
    expect(seen(sc as Sock)).toEqual(['from a', 'marker from c'])
    expect(seen(sd as Sock)).toEqual(['marker from c']) // muted a: not delivered
    expect((sb as Sock).events.some((e) => e.type === 'reaction')).toBe(false)
    expect((sc as Sock).events.some((e) => e.type === 'reaction')).toBe(true)
    for (const s of [sa, sb, sc, sd] as Sock[]) s.close()
  })

  it('stops delivering for a clip once it is hidden', async () => {
    const { members, clipId } = await scene(2)
    const [a, b] = members as [TestUser, TestUser]
    const sb = await Sock.authed(b)
    await sb.subscribe(clipId)
    await t.db.dareAttempt.update({ where: { id: clipId }, data: { hiddenAt: new Date() } })
    await t.app.realtime.publishComment({ id: 'x', attemptId: clipId, author: { id: a.id, username: 'a', displayName: null, avatarUrl: null }, body: 'late', createdAt: new Date().toISOString() }, a.id)
    await sb.barrier()
    expect(sb.events.some((e) => e.type === 'comment.created')).toBe(false)
    sb.close()
  })

  it('delivers new DMs to both participants only', async () => {
    const [a, b, outsider] = await Promise.all([makeUser(t), makeUser(t), makeUser(t)])
    await befriend(a, b)
    await befriend(a, outsider)
    const id = (await call(a, 'POST', '/dm/threads', { userId: b.id })).json().id as string
    const [sa, sa2, sb, so] = await Promise.all([Sock.authed(a), Sock.authed(a), Sock.authed(b), Sock.authed(outsider)])
    const sent = (await call(a, 'POST', `/dm/threads/${id}/messages`, { body: 'psst' })).json()
    for (const s of [sa, sa2, sb] as Sock[]) expect((await s.next('dm.message')).message).toEqual(sent)
    await (so as Sock).barrier()
    expect((so as Sock).events.some((e) => e.type === 'dm.message')).toBe(false)
    for (const s of [sa, sa2, sb, so] as Sock[]) s.close()
  })

  it('does not deliver DMs after a block', async () => {
    const [a, b] = await Promise.all([makeUser(t), makeUser(t)])
    await befriend(a, b)
    const id = (await call(a, 'POST', '/dm/threads', { userId: b.id })).json().id as string
    const sb = await Sock.authed(b)
    await block(b, a)
    expect((await call(a, 'POST', `/dm/threads/${id}/messages`, { body: 'hello?' })).statusCode).toBe(404)
    await sb.barrier()
    expect(sb.events.some((e) => e.type === 'dm.message')).toBe(false)
    sb.close()
  })

  it('caps subscriptions per socket', async () => {
    const owner = await makeUser(t)
    const viewer = await makeUser(t)
    const groupId = await makeGroup(owner, [viewer])
    const clips = await Promise.all(Array.from({ length: 6 }, () => seedClip(owner, groupId)))
    const sock = await Sock.authed(viewer)
    for (const id of clips.slice(0, 5)) await sock.subscribe(id)
    sock.send({ type: 'subscribe', attemptId: clips[5] })
    expect((await sock.next('error')).code).toBe('TOO_MANY_SUBSCRIPTIONS')
    sock.close()
  })

  it('keeps the newest five sockets per user', async () => {
    const user = await makeUser(t)
    const socks: Sock[] = []
    for (let i = 0; i < 6; i++) socks.push(await Sock.authed(user))
    expect(await (socks[0] as Sock).closed).toBe(4409)
    for (const s of socks.slice(1)) s.close()
  })

  it('sweep ends revoked sessions and drops subscriptions that are no longer visible', async () => {
    const { author, members, clipId } = await scene(2)
    const [a, b] = members as [TestUser, TestUser]
    const sa = await Sock.authed(a)
    const sb = await Sock.authed(b)
    await sa.subscribe(clipId)
    await sb.subscribe(clipId)
    await t.db.block.create({ data: { blockerId: a.id, blockedId: author.id } })
    await t.db.mobileRefreshToken.updateMany({ where: { userId: b.id }, data: { revokedAt: new Date() } })
    await t.app.realtime.sweep()
    expect(await sb.closed).toBe(4440)
    await sa.next('unsubscribed', (e) => e.attemptId === clipId)
    await comment(author, clipId, 'after sweep')
    await sa.barrier()
    expect(sa.events.some((e) => e.type === 'comment.created')).toBe(false)
    sa.close()
  })
})
