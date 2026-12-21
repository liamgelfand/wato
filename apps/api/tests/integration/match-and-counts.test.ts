import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { signWebhook } from '../../src/services/media/webhook.js'
import { createMatchProvider, mockMatchProvider, noneMatchProvider, type MatchProvider } from '../../src/services/match.js'
import { createTestApp, makeUser, uid, type TestApp, type TestUser } from '../helpers.js'

let t: TestApp
let provider: MatchProvider = noneMatchProvider
beforeAll(async () => {
  t = await createTestApp({}, { match: { check: (i) => provider.check(i) } })
})
afterAll(async () => {
  await t.close()
})

const call = (user: TestUser, method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, payload?: unknown) =>
  t.app.inject({ method, url, headers: user.headers, ...(payload !== undefined && { payload: payload as object }) })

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

async function postClip(giver: TestUser, poster: TestUser, groupId: string) {
  const dare = await call(giver, 'POST', '/dares', {
    invite: { type: 'GROUP', groupId },
    title: 'Sing the menu',
    description: 'Sing a dining hall menu like an opera star.',
    category: 'FUNNY',
  })
  expect(dare.statusCode, dare.body).toBe(201)
  const started = await call(poster, 'POST', `/dares/${dare.json().id}/attempts`, {})
  expect(started.statusCode, started.body).toBe(201)
  const attemptId = started.json().attempt.id as string
  const streamUid = (await t.db.clip.findUniqueOrThrow({ where: { attemptId } })).streamUid
  const raw = JSON.stringify({ uid: streamUid, readyToStream: true, duration: 20, status: { state: 'ready' } })
  const res = await t.app.inject({
    method: 'POST',
    url: '/webhooks/stream',
    headers: { 'content-type': 'application/json', 'webhook-signature': signWebhook(t.env.STREAM_WEBHOOK_SECRET ?? '', raw, Math.floor(Date.now() / 1000)) },
    payload: raw,
  })
  expect(res.statusCode, res.body).toBe(204)
  return { attemptId, dareId: dare.json().id as string }
}

/** The match check runs after the webhook answers, so give it a moment to settle. */
const settle = () => new Promise((r) => setTimeout(r, 100))
const labelOf = async (attemptId: string) => {
  await settle()
  return (await t.db.dareAttempt.findUniqueOrThrow({ where: { id: attemptId } })).matchLabel
}

describe('match label', () => {
  it('stores nothing with the none provider, and the clip still posts', async () => {
    provider = noneMatchProvider
    const a = await makeUser(t)
    const b = await makeUser(t)
    const g = await makeGroup(a, [b])
    const { attemptId } = await postClip(a, b, g)
    expect(await labelOf(attemptId)).toBeNull()
    expect((await t.db.dareAttempt.findUniqueOrThrow({ where: { id: attemptId } })).status).toBe('POSTED')
  })

  it('stores MATCHES from the mock provider and exposes only a boolean', async () => {
    provider = mockMatchProvider
    const a = await makeUser(t)
    const b = await makeUser(t)
    const g = await makeGroup(a, [b])
    const { attemptId, dareId } = await postClip(a, b, g)
    await vi.waitFor(async () => expect(await labelOf(attemptId)).toBe('MATCHES'))
    const page = (await call(a, 'GET', `/dares/${dareId}/attempts`)).json()
    expect(page.items[0]).toMatchObject({ id: attemptId, matchesChallenge: true })
  })

  it('stores UNSURE without a badge; a throwing provider never blocks the clip', async () => {
    provider = { check: async () => 'UNSURE' }
    const a = await makeUser(t)
    const b = await makeUser(t)
    const g = await makeGroup(a, [b])
    const unsure = await postClip(a, b, g)
    expect(await labelOf(unsure.attemptId)).toBe('UNSURE')
    expect((await call(a, 'GET', `/dares/${unsure.dareId}/attempts`)).json().items[0].matchesChallenge).toBe(false)

    provider = { check: async () => Promise.reject(new Error('boom')) }
    const failed = await postClip(a, b, g)
    expect(await labelOf(failed.attemptId)).toBeNull()
    expect((await t.db.dareAttempt.findUniqueOrThrow({ where: { id: failed.attemptId } })).status).toBe('POSTED')
  })

  it('checks a clip once: a replayed ready webhook does not call the provider again', async () => {
    const check = vi.fn(async () => 'MATCHES' as const)
    provider = { check }
    const a = await makeUser(t)
    const b = await makeUser(t)
    const g = await makeGroup(a, [b])
    const { attemptId } = await postClip(a, b, g)
    await settle()
    const streamUid = (await t.db.clip.findUniqueOrThrow({ where: { attemptId } })).streamUid
    const raw = JSON.stringify({ uid: streamUid, readyToStream: true, duration: 20, status: { state: 'ready' } })
    const res = await t.app.inject({
      method: 'POST',
      url: '/webhooks/stream',
      headers: { 'content-type': 'application/json', 'webhook-signature': signWebhook(t.env.STREAM_WEBHOOK_SECRET ?? '', raw, Math.floor(Date.now() / 1000)) },
      payload: raw,
    })
    expect(res.statusCode).toBe(204)
    await settle()
    expect(check).toHaveBeenCalledTimes(1)
  })

  it('falls back to none when anthropic is selected without a key', () => {
    expect(createMatchProvider({ MATCH_PROVIDER: 'anthropic', MATCH_MODEL: 'm' })).toBe(noneMatchProvider)
    expect(createMatchProvider({ MATCH_PROVIDER: 'mock', MATCH_MODEL: 'm' })).toBe(mockMatchProvider)
  })
})

describe('group-only counts', () => {
  it('lets group members toggle once and hides the count from everyone else', async () => {
    provider = noneMatchProvider
    const giver = await makeUser(t)
    const poster = await makeUser(t)
    const voter = await makeUser(t)
    const voter2 = await makeUser(t)
    const outsider = await makeUser(t)
    const g = await makeGroup(giver, [poster, voter, voter2])
    const { attemptId } = await postClip(giver, poster, g)
    const url = `/attempts/${attemptId}/counts`

    expect((await call(voter, 'GET', url)).json()).toEqual({ eligible: true, count: 0, mine: false })
    expect((await call(voter, 'PUT', url)).json()).toEqual({ eligible: true, count: 1, mine: true })
    expect((await call(voter, 'PUT', url)).json()).toEqual({ eligible: true, count: 1, mine: true })
    expect((await call(voter2, 'PUT', url)).json()).toMatchObject({ count: 2 })
    // The clip owner is a member: sees the count, cannot add to it.
    expect((await call(poster, 'GET', url)).json()).toEqual({ eligible: true, count: 2, mine: false })
    expect((await call(outsider, 'GET', url)).json()).toEqual({ eligible: false, count: null, mine: false })
    expect((await call(voter, 'DELETE', url)).json()).toMatchObject({ count: 1, mine: false })
    expect((await call(voter, 'DELETE', url)).json()).toMatchObject({ count: 1, mine: false })
    expect(await t.db.clipCount.count({ where: { attemptId } })).toBe(1)
  })

  it('rejects non-members and self-marks, and never puts a count in clip payloads', async () => {
    const giver = await makeUser(t)
    const poster = await makeUser(t)
    const outsider = await makeUser(t)
    const g = await makeGroup(giver, [poster])
    const { attemptId, dareId } = await postClip(giver, poster, g)
    const url = `/attempts/${attemptId}/counts`

    const nonMember = await call(outsider, 'PUT', url)
    expect(nonMember.statusCode).toBe(403)
    expect(nonMember.json().error.code).toBe('NOT_GROUP_MEMBER')
    const own = await call(poster, 'PUT', url)
    expect(own.statusCode).toBe(403)
    expect(own.json().error.code).toBe('OWN_CLIP')
    expect((await call(outsider, 'DELETE', url)).json()).toEqual({ eligible: false, count: null, mine: false })
    expect(await t.db.clipCount.count({ where: { attemptId } })).toBe(0)
    expect((await call(outsider, 'GET', `/dares/${dareId}/attempts`)).body).not.toContain('"count"')
  })

  it('treats a pending member as an outsider and unknown clips as 404', async () => {
    const giver = await makeUser(t)
    const poster = await makeUser(t)
    const pending = await makeUser(t)
    const g = await makeGroup(giver, [poster, pending])
    const { attemptId } = await postClip(giver, poster, g)
    await t.db.groupMember.updateMany({ where: { groupId: g, userId: pending.id }, data: { status: 'PENDING' } })
    expect((await call(pending, 'PUT', `/attempts/${attemptId}/counts`)).statusCode).toBe(403)
    expect((await call(pending, 'GET', '/attempts/nope/counts')).statusCode).toBe(404)
  })
})
