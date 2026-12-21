import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { signWebhook } from '../../src/services/media/webhook.js'
import { createTestApp, makeUser, uid, type TestApp, type TestUser } from '../helpers.js'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => {
  await t.close()
})

type Method = 'GET' | 'POST' | 'DELETE'
const call = (user: TestUser | null, method: Method, url: string, payload?: unknown) =>
  t.app.inject({ method, url, headers: user ? user.headers : {}, ...(payload !== undefined && { payload: payload as object }) })

async function befriend(a: TestUser, b: TestUser) {
  await t.db.friendship.create({ data: { requesterId: a.id, addresseeId: b.id, status: 'ACCEPTED' } })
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

const custom = { title: 'Sing the menu', description: 'Sing a dining hall menu like an opera star.', category: 'FUNNY' }

async function dareFriend(giver: TestUser, target: TestUser, extra: Record<string, unknown> = {}) {
  const res = await call(giver, 'POST', '/dares', { invite: { type: 'USER', userId: target.id }, ...custom, ...extra })
  expect(res.statusCode, res.body).toBe(201)
  return res.json() as { id: string; state: string; myResponse: string | null; targetResponse: string | null }
}

async function dareGroup(giver: TestUser, groupId: string, extra: Record<string, unknown> = {}) {
  const res = await call(giver, 'POST', '/dares', { invite: { type: 'GROUP', groupId }, ...custom, ...extra })
  expect(res.statusCode, res.body).toBe(201)
  return res.json() as { id: string }
}

async function startAttempt(user: TestUser, dareId: string, body: unknown = {}) {
  const res = await call(user, 'POST', `/dares/${dareId}/attempts`, body)
  expect(res.statusCode, res.body).toBe(201)
  return res.json() as {
    attempt: { id: string; status: string; clip: { status: string } }
    upload: { video: { url: string }; poster: { url: string } | null; maxDurationSeconds: number }
  }
}

/** The uid Stream (fake) issued for the attempt. */
async function uidOf(attemptId: string) {
  return (await t.db.clip.findUniqueOrThrow({ where: { attemptId } })).streamUid
}

function webhook(payload: Record<string, unknown>, opts: { secret?: string; time?: number; signature?: string } = {}) {
  const raw = JSON.stringify(payload)
  const time = opts.time ?? Math.floor(Date.now() / 1000)
  return t.app.inject({
    method: 'POST',
    url: '/webhooks/stream',
    headers: { 'content-type': 'application/json', 'webhook-signature': opts.signature ?? signWebhook(opts.secret ?? t.env.STREAM_WEBHOOK_SECRET ?? '', raw, time) },
    payload: raw,
  })
}

const ready = (uidValue: string, duration = 20) => webhook({ uid: uidValue, readyToStream: true, duration, status: { state: 'ready' } })

/** Starts an attempt and runs it to a posted clip. */
async function postClip(user: TestUser, dareId: string) {
  const { attempt } = await startAttempt(user, dareId)
  const res = await ready(await uidOf(attempt.id))
  expect(res.statusCode, res.body).toBe(204)
  return attempt.id
}

describe('creating dares', () => {
  it('creates a direct dare for a friend from custom text and from a template', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await befriend(a, b)
    const dare = await dareFriend(a, b)
    expect(dare).toMatchObject({ state: 'OPEN', myResponse: null })

    const tpl = (await call(a, 'GET', '/dares/templates?category=FOOD')).json().items[0]
    const res = await call(a, 'POST', '/dares', { invite: { type: 'USER', userId: b.id }, templateId: tpl.id, expiresInHours: 2 })
    expect(res.statusCode, res.body).toBe(201)
    expect(res.json()).toMatchObject({ title: tpl.title, templateId: tpl.id, category: 'FOOD' })
  })

  it('lists templates and rejects unknown ones', async () => {
    const a = await makeUser(t)
    const all = (await call(a, 'GET', '/dares/templates')).json().items
    expect(all.length).toBeGreaterThan(20)
    const b = await makeUser(t)
    await befriend(a, b)
    const res = await call(a, 'POST', '/dares', { invite: { type: 'USER', userId: b.id }, templateId: 'nope' })
    expect(res.json().error.code).toBe('UNKNOWN_TEMPLATE')
  })

  it('enforces the dare policy without echoing the text', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await befriend(a, b)
    const res = await call(a, 'POST', '/dares', {
      invite: { type: 'USER', userId: b.id },
      title: 'Chug a beer',
      description: 'Then steal a bike from the quad.',
      category: 'FUNNY',
    })
    expect(res.statusCode).toBe(422)
    const error = res.json().error
    expect(error.code).toBe('DARE_POLICY_VIOLATION')
    expect(error.details.map((d: { message: string }) => d.message)).toEqual(expect.arrayContaining(['ALCOHOL_CHUGGING', 'ILLEGAL']))
    expect(res.body).not.toContain('bike')
    expect(await t.db.dare.count({ where: { giverId: a.id } })).toBe(0)
  })

  it('only allows dares for friends and groups you belong to, hiding everything else behind 404', async () => {
    const a = await makeUser(t)
    const stranger = await makeUser(t)
    const friend = await makeUser(t)
    await befriend(a, friend)
    const target = (id: string) => call(a, 'POST', '/dares', { invite: { type: 'USER', userId: id }, ...custom })
    expect((await target(stranger.id)).statusCode).toBe(404)
    expect((await target('missing-user')).statusCode).toBe(404)
    expect((await target(a.id)).statusCode).toBe(400)
    await t.db.block.create({ data: { blockerId: friend.id, blockedId: a.id } })
    expect((await target(friend.id)).statusCode).toBe(404)

    const otherGroup = await makeGroup(stranger)
    expect((await call(a, 'POST', '/dares', { invite: { type: 'GROUP', groupId: otherGroup }, ...custom })).statusCode).toBe(404)
  })

  it('validates input and requires an adult account', async () => {
    const a = await makeUser(t)
    expect((await call(a, 'POST', '/dares', { invite: { type: 'USER', userId: 'x' } })).statusCode).toBe(400)
    expect((await call(a, 'POST', '/dares', { invite: { type: 'USER', userId: 'x' }, ...custom, expiresInHours: 9999 })).statusCode).toBe(400)
    expect((await call(null, 'POST', '/dares', {})).statusCode).toBe(401)
    const minor = await makeUser(t, { adult: false })
    expect((await call(minor, 'GET', '/dares')).json().error.code).toBe('AGE_CONFIRMATION_REQUIRED')
  })

  it('rate limits dares to the same friend', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await befriend(a, b)
    for (let i = 0; i < 5; i++) await dareFriend(a, b)
    const res = await call(a, 'POST', '/dares', { invite: { type: 'USER', userId: b.id }, ...custom })
    expect(res.statusCode).toBe(429)
  })
})

describe('receiving, accepting, declining and expiry', () => {
  it('paginates received dares with a cursor', async () => {
    const b = await makeUser(t)
    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      const a = await makeUser(t)
      await befriend(a, b)
      ids.push((await dareFriend(a, b)).id)
    }
    const p1 = (await call(b, 'GET', '/dares?limit=2')).json()
    const p2 = (await call(b, 'GET', `/dares?limit=2&cursor=${p1.nextCursor}`)).json()
    expect(p1.items).toHaveLength(2)
    expect(p2.items).toHaveLength(1)
    expect(p2.nextCursor).toBeNull()
    expect([...p1.items, ...p2.items].map((d: { id: string }) => d.id).sort()).toEqual([...ids].sort())
    expect((await call(b, 'GET', '/dares?cursor=garbage')).statusCode).toBe(400)
  })

  it('lists received and sent challenges; any eligible user can open one', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    const c = await makeUser(t)
    await befriend(a, b)
    const dare = await dareFriend(a, b)
    expect((await call(b, 'GET', '/dares')).json().items.map((d: { id: string }) => d.id)).toContain(dare.id)
    expect((await call(a, 'GET', '/dares?role=sent')).json().items.map((d: { id: string }) => d.id)).toContain(dare.id)
    expect((await call(a, 'GET', '/dares')).json().items).toHaveLength(0)
    expect((await call(b, 'GET', `/dares/${dare.id}`)).statusCode).toBe(200)
    expect((await call(c, 'GET', `/dares/${dare.id}`)).statusCode).toBe(200)
    expect((await call(c, 'GET', '/dares')).json().items).toHaveLength(0)
    expect((await call(c, 'GET', '/dares?role=open')).json().items.map((d: { id: string }) => d.id)).toContain(dare.id)
  })

  it('browses open challenges by trending (most clips first, then newest) or new, with paging', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    const c = await makeUser(t)
    const quiet = (await call(a, 'POST', '/dares', custom)).json() as { id: string }
    const hot = (await call(a, 'POST', '/dares', custom)).json() as { id: string }
    const warm = (await call(a, 'POST', '/dares', custom)).json() as { id: string }
    const fresh = (await call(a, 'POST', '/dares', custom)).json() as { id: string }
    await postClip(b, hot.id)
    await postClip(c, hot.id)
    await postClip(b, warm.id)
    const mine = (items: { id: string; giver: { id: string } }[]) => items.filter((d) => d.giver.id === a.id).map((d) => d.id)

    const trending = (await call(c, 'GET', '/dares?role=open&sort=trending&limit=50')).json()
    expect(mine(trending.items)).toEqual([hot.id, warm.id, fresh.id, quiet.id])
    expect(trending.items.find((d: { id: string }) => d.id === hot.id).attemptCount).toBe(2)
    const newest = (await call(c, 'GET', '/dares?role=open&sort=new&limit=50')).json()
    expect(mine(newest.items)).toEqual([fresh.id, warm.id, hot.id, quiet.id])

    const seen: string[] = []
    let cursor: string | undefined
    do {
      const page = (await call(c, 'GET', `/dares?role=open&sort=trending&limit=2${cursor ? `&cursor=${cursor}` : ''}`)).json()
      seen.push(...page.items.map((d: { id: string }) => d.id))
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen.indexOf(hot.id)).toBeLessThan(seen.indexOf(quiet.id))
    expect((await call(c, 'GET', '/dares?role=open&sort=trending&cursor=garbage')).statusCode).toBe(400)
    expect((await call(c, 'GET', '/dares?sort=hot')).statusCode).toBe(400)

    const clips = (await call(a, 'GET', `/dares/${hot.id}/attempts`)).json()
    expect(clips.items).toHaveLength(2)
    expect((await call(a, 'GET', `/dares/${quiet.id}/attempts`)).json().items).toHaveLength(0)
    expect((await call(a, 'GET', '/dares/nope/attempts')).statusCode).toBe(404)
  })

  it('declining is private: no penalty, hidden from the active list, the giver sees it, reversible', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await befriend(a, b)
    const dare = await dareFriend(a, b)
    expect((await call(b, 'POST', `/dares/${dare.id}/decline`)).statusCode).toBe(204)
    expect((await call(b, 'GET', '/dares')).json().items).toHaveLength(0)
    expect((await call(b, 'GET', '/dares?state=all')).json().items[0].myResponse).toBe('DECLINED')
    expect((await call(a, 'GET', `/dares/${dare.id}`)).json().targetResponse).toBe('DECLINED')
    // The decline never reaches the feed and the decliner has no attempt or points record.
    expect((await call(b, 'GET', '/feed')).json().items).toHaveLength(0)
    expect(await t.db.dareAttempt.count({ where: { userId: b.id } })).toBe(0)
    const accepted = await call(b, 'POST', `/dares/${dare.id}/accept`)
    expect(accepted.json().myResponse).toBe('ACCEPTED')
  })

  it('only recipients can respond; the giver and outsiders get 404', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    const c = await makeUser(t)
    await befriend(a, b)
    const dare = await dareFriend(a, b)
    for (const who of [a, c]) {
      expect((await call(who, 'POST', `/dares/${dare.id}/accept`)).statusCode).toBe(404)
      expect((await call(who, 'POST', `/dares/${dare.id}/decline`)).statusCode).toBe(404)
    }
  })

  it('expires dares: reads say EXPIRED and responses and attempts are refused', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await befriend(a, b)
    const dare = await dareFriend(a, b, { expiresInHours: 1 })
    t.clock.now = new Date(Date.now() + 2 * 3_600_000)
    try {
      expect((await call(b, 'GET', `/dares/${dare.id}`)).json().state).toBe('EXPIRED')
      expect((await call(b, 'GET', '/dares')).json().items).toHaveLength(0)
      expect((await call(b, 'GET', '/dares?state=all')).json().items).toHaveLength(1)
      expect((await call(b, 'POST', `/dares/${dare.id}/accept`)).json().error.code).toBe('DARE_CLOSED')
      expect((await call(b, 'POST', `/dares/${dare.id}/attempts`, {})).json().error.code).toBe('DARE_CLOSED')
    } finally {
      t.clock.now = null
    }
  })

  it('lets the giver cancel while open, and nobody else', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await befriend(a, b)
    const dare = await dareFriend(a, b)
    expect((await call(b, 'DELETE', `/dares/${dare.id}`)).statusCode).toBe(404)
    expect((await call(a, 'DELETE', `/dares/${dare.id}`)).statusCode).toBe(204)
    expect((await call(a, 'DELETE', `/dares/${dare.id}`)).statusCode).toBe(404)
    expect((await call(b, 'POST', `/dares/${dare.id}/accept`)).json().error.code).toBe('DARE_CLOSED')
  })

  it('hides dares from a blocked giver', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await befriend(a, b)
    const dare = await dareFriend(a, b)
    await t.db.block.create({ data: { blockerId: b.id, blockedId: a.id } })
    expect((await call(b, 'GET', `/dares/${dare.id}`)).statusCode).toBe(404)
    expect((await call(b, 'GET', '/dares')).json().items).toHaveLength(0)
  })

  it('delivers group invites to members, while the challenge itself stays open to everyone', async () => {
    const owner = await makeUser(t)
    const m1 = await makeUser(t)
    const m2 = await makeUser(t)
    const outsider = await makeUser(t)
    const gid = await makeGroup(owner, [m1, m2])
    const dare = await dareGroup(owner, gid)
    expect((await call(m1, 'GET', '/dares')).json().items.map((d: { id: string }) => d.id)).toContain(dare.id)
    expect((await call(outsider, 'GET', `/dares/${dare.id}`)).statusCode).toBe(200)
    expect((await call(outsider, 'GET', '/dares')).json().items).toHaveLength(0)
    expect((await call(outsider, 'POST', `/dares/${dare.id}/accept`)).statusCode).toBe(404)
    expect((await call(owner, 'POST', `/dares/${dare.id}/accept`)).statusCode).toBe(404)
    // One member declining does not affect another, and the giver does not learn who declined.
    await call(m1, 'POST', `/dares/${dare.id}/decline`)
    expect((await call(m2, 'GET', '/dares')).json().items).toHaveLength(1)
    expect((await call(owner, 'GET', `/dares/${dare.id}`)).json().targetResponse).toBeNull()
  })
})

describe('attempts, clips and the video pipeline', () => {
  it('walks upload, processing and ready; the clip posts without anyone confirming it', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await befriend(a, b)
    const dare = await dareFriend(a, b)
    const started = await startAttempt(b, dare.id, { poster: { contentType: 'image/jpeg', bytes: 1000 } })
    expect(started.attempt).toMatchObject({ status: 'UPLOADING', clip: { status: 'AWAITING_UPLOAD' } })
    expect(started.upload.maxDurationSeconds).toBe(60)
    expect(started.upload.video.url).toContain('fake-stream.invalid')
    expect(started.upload.poster?.url).toContain('fake-r2.invalid/posters/')
    const key = t.storage.presigned.at(-1)
    expect(key).toMatchObject({ contentType: 'image/jpeg', contentLength: 1000 })
    // Not visible to anyone else while uploading.
    expect((await call(a, 'GET', `/attempts/${started.attempt.id}`)).statusCode).toBe(404)

    t.storage.put(key?.key ?? '', { size: 1000, contentType: 'image/jpeg' })
    const processing = (await call(b, 'POST', `/attempts/${started.attempt.id}/uploaded`)).json()
    expect(processing).toMatchObject({ status: 'PROCESSING', clip: { status: 'PROCESSING', playback: null } })

    expect((await ready(await uidOf(started.attempt.id), 25.5)).statusCode).toBe(204)
    const done = (await call(b, 'GET', `/attempts/${started.attempt.id}`)).json()
    expect(done).toMatchObject({ status: 'POSTED', clip: { status: 'READY', durationSec: 25.5 } })
    expect(done.clip.playback.hlsUrl).toContain('fake-stream.invalid')
    expect(done.clip.playback.posterUrl).toContain('posters/')
    expect((await call(a, 'GET', `/attempts/${started.attempt.id}`)).statusCode).toBe(200)
    expect((await call(a, 'GET', `/dares/${dare.id}`)).json()).toMatchObject({ state: 'OPEN', attemptCount: 1 })
    expect((await call(b, 'GET', `/dares/${dare.id}`)).json().myAttemptId).toBe(started.attempt.id)
  })

  it('drops an unverifiable poster instead of trusting the client', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await befriend(a, b)
    const dare = await dareFriend(a, b)
    const { attempt } = await startAttempt(b, dare.id, { poster: { contentType: 'image/webp', bytes: 10 } })
    const key = t.storage.presigned.at(-1)?.key ?? ''
    t.storage.put(key, { size: 10, contentType: 'text/html' })
    await call(b, 'POST', `/attempts/${attempt.id}/uploaded`)
    await ready(await uidOf(attempt.id))
    const row = await t.db.clip.findUniqueOrThrow({ where: { attemptId: attempt.id } })
    expect(row.posterKey).toBeNull()
    expect(await t.storage.head(key)).toBeNull()
  })

  it('validates the poster request and the one-attempt rule', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await befriend(a, b)
    const dare = await dareFriend(a, b)
    expect((await call(b, 'POST', `/dares/${dare.id}/attempts`, { poster: { contentType: 'text/html', bytes: 5 } })).statusCode).toBe(400)
    expect((await call(b, 'POST', `/dares/${dare.id}/attempts`, { poster: { contentType: 'image/jpeg', bytes: 10_000_000 } })).statusCode).toBe(400)
    await postClip(b, dare.id)
    // One attempt per person; a posted clip does not close the challenge for others.
    expect((await call(b, 'POST', `/dares/${dare.id}/attempts`, {})).json().error.code).toBe('ALREADY_ATTEMPTED')
    const c = await makeUser(t)
    expect((await call(c, 'POST', `/dares/${dare.id}/attempts`, {})).statusCode).toBe(201)
  })

  it('restarts an unfinished or failed attempt with a fresh upload slot', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await befriend(a, b)
    const dare = await dareFriend(a, b)
    const first = await startAttempt(b, dare.id)
    const firstUid = await uidOf(first.attempt.id)
    const second = await startAttempt(b, dare.id)
    expect(second.attempt.id).toBe(first.attempt.id)
    expect(await uidOf(second.attempt.id)).not.toBe(firstUid)
    // The superseded slot is cleaned up.
    await new Promise((r) => setTimeout(r, 20))
    expect(t.video.deleted).toContain(firstUid)
    // An error from Stream fails the attempt, which can then be retried.
    const uid2 = await uidOf(second.attempt.id)
    await webhook({ uid: uid2, status: { state: 'error', errorReasonCode: 'ERR_BAD_CODEC' } })
    const failed = (await call(b, 'GET', `/attempts/${second.attempt.id}`)).json()
    expect(failed).toMatchObject({ status: 'FAILED', clip: { status: 'FAILED', failureCode: 'ERR_BAD_CODEC' } })
    const third = await startAttempt(b, dare.id)
    expect(third.attempt.id).toBe(first.attempt.id)
    expect(third.attempt.status).toBe('UPLOADING')
  })

  it('rejects clips over the duration cap and removes the video', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await befriend(a, b)
    const dare = await dareFriend(a, b)
    const { attempt } = await startAttempt(b, dare.id)
    const clipUid = await uidOf(attempt.id)
    expect((await ready(clipUid, 61.5)).statusCode).toBe(204)
    expect((await call(b, 'GET', `/attempts/${attempt.id}`)).json()).toMatchObject({
      status: 'FAILED',
      clip: { status: 'REJECTED', failureCode: 'CLIP_TOO_LONG' },
    })
    expect(t.video.deleted).toContain(clipUid)
    expect((await call(a, 'GET', '/feed')).json().items).toHaveLength(0)
  })

  it('makes the cap configurable between 30 and 60 seconds', async () => {
    const short = await createTestApp({ CLIP_MAX_SECONDS: '30' })
    try {
      const a = await makeUser(short)
      const b = await makeUser(short)
      await short.db.friendship.create({ data: { requesterId: a.id, addresseeId: b.id, status: 'ACCEPTED' } })
      const dare = await short.app.inject({ method: 'POST', url: '/dares', headers: a.headers, payload: { invite: { type: 'USER', userId: b.id }, ...custom } })
      const res = await short.app.inject({ method: 'POST', url: `/dares/${dare.json().id}/attempts`, headers: b.headers, payload: {} })
      expect(res.json().upload.maxDurationSeconds).toBe(30)
    } finally {
      await short.close()
    }
  })

  it('verifies webhook signatures and ignores unknown or replayed events', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await befriend(a, b)
    const dare = await dareFriend(a, b)
    const { attempt } = await startAttempt(b, dare.id)
    const clipUid = await uidOf(attempt.id)
    const payload = { uid: clipUid, readyToStream: true, duration: 12 }
    expect((await webhook(payload, { secret: 'wrong-secret-value-0000' })).statusCode).toBe(401)
    expect((await webhook(payload, { time: Math.floor(Date.now() / 1000) - 3600 })).statusCode).toBe(401)
    expect((await webhook(payload, { signature: 'nonsense' })).statusCode).toBe(401)
    const unsigned = await t.app.inject({ method: 'POST', url: '/webhooks/stream', payload })
    expect(unsigned.statusCode).toBe(401)
    expect((await call(b, 'GET', `/attempts/${attempt.id}`)).json().clip.status).toBe('AWAITING_UPLOAD')

    expect((await webhook({ uid: 'unknown-video', readyToStream: true, duration: 5 })).statusCode).toBe(204)
    expect((await webhook(payload)).statusCode).toBe(204)
    // Replay (or a late error) cannot change a finished clip.
    expect((await webhook(payload)).statusCode).toBe(204)
    expect((await webhook({ uid: clipUid, status: { state: 'error' } })).statusCode).toBe(204)
    expect((await call(b, 'GET', `/attempts/${attempt.id}`)).json()).toMatchObject({ status: 'POSTED', clip: { status: 'READY' } })
    expect((await webhook({ nope: true })).statusCode).toBe(400)
  })

  it('lets only the owner mark an upload finished or delete the attempt', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await befriend(a, b)
    const dare = await dareFriend(a, b)
    const { attempt } = await startAttempt(b, dare.id)
    expect((await call(a, 'POST', `/attempts/${attempt.id}/uploaded`)).statusCode).toBe(404)
    expect((await call(a, 'DELETE', `/attempts/${attempt.id}`)).statusCode).toBe(404)
    const clipUid = await uidOf(attempt.id)
    expect((await call(b, 'DELETE', `/attempts/${attempt.id}`)).statusCode).toBe(204)
    await new Promise((r) => setTimeout(r, 20))
    expect(t.video.deleted).toContain(clipUid)
    expect(await t.db.clip.count({ where: { attemptId: attempt.id } })).toBe(0)
  })

  it('expires the upload window', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await befriend(a, b)
    const dare = await dareFriend(a, b)
    const { attempt } = await startAttempt(b, dare.id)
    t.clock.now = new Date(Date.now() + 2 * 3_600_000)
    try {
      expect((await call(b, 'POST', `/attempts/${attempt.id}/uploaded`)).json().error.code).toBe('UPLOAD_EXPIRED')
    } finally {
      t.clock.now = null
    }
  })
})

describe('open challenges', () => {
  it('lets anyone eligible attempt a challenge, with or without an invite, and many people attempt the same one', async () => {
    const giver = await makeUser(t)
    const friend = await makeUser(t)
    await befriend(giver, friend)
    const stranger = await makeUser(t)
    const other = await makeUser(t)
    const openDare = await call(giver, 'POST', '/dares', { ...custom })
    expect(openDare.statusCode, openDare.body).toBe(201)
    expect(openDare.json().invite).toBeNull()
    const id = openDare.json().id as string
    const ids = [await postClip(friend, id), await postClip(stranger, id), await postClip(other, id)]
    expect(new Set(ids).size).toBe(3)
    expect((await call(other, 'GET', `/dares/${id}`)).json()).toMatchObject({ state: 'OPEN', attemptCount: 3 })
    // A friend invite does not stop strangers: the invitee is just notified.
    const invited = await dareFriend(giver, friend)
    await postClip(stranger, invited.id)
    expect(await t.db.dareAttempt.count({ where: { dareId: invited.id } })).toBe(1)
  })

  it('posts the clip as soon as the media is ready, with no confirm or dispute step', async () => {
    const giver = await makeUser(t)
    const a = await makeUser(t)
    const viewer = await makeUser(t)
    const dare = (await call(giver, 'POST', '/dares', { ...custom })).json()
    const { attempt } = await startAttempt(a, dare.id)
    expect((await call(viewer, 'GET', `/attempts/${attempt.id}`)).statusCode).toBe(404)
    expect((await ready(await uidOf(attempt.id))).statusCode).toBe(204)
    const seen = await call(viewer, 'GET', `/attempts/${attempt.id}`)
    expect(seen.statusCode).toBe(200)
    expect(seen.json()).toMatchObject({ status: 'POSTED', clip: { status: 'READY' } })
    expect(seen.json().postedAt).toBeTruthy()
    for (const path of ['confirm', 'dispute']) {
      expect((await call(giver, 'POST', `/attempts/${attempt.id}/${path}`, { reason: 'OTHER' })).statusCode).toBe(404)
    }
  })

  it('notifies invitees and treats invites as optional', async () => {
    const giver = await makeUser(t)
    const friend = await makeUser(t)
    const member = await makeUser(t)
    await befriend(giver, friend)
    const gid = await makeGroup(giver, [member])
    expect((await call(giver, 'POST', '/dares', { ...custom })).statusCode).toBe(201)
    expect(await t.db.notification.count({ where: { type: 'CHALLENGE_INVITE', userId: { in: [friend.id, member.id] } } })).toBe(0)
    const direct = await dareFriend(giver, friend)
    const group = await dareGroup(giver, gid)
    expect(await t.db.notification.findFirstOrThrow({ where: { userId: friend.id, type: 'CHALLENGE_INVITE' } })).toMatchObject({ referenceId: direct.id })
    expect(await t.db.notification.findFirstOrThrow({ where: { userId: member.id, type: 'CHALLENGE_INVITE' } })).toMatchObject({ referenceId: group.id })
    expect(await t.db.notification.count({ where: { userId: giver.id, type: 'CHALLENGE_INVITE' } })).toBe(0)
    // Inviting someone you cannot invite is still refused.
    expect((await call(giver, 'POST', '/dares', { invite: { type: 'USER', userId: (await makeUser(t)).id }, ...custom })).statusCode).toBe(404)
  })

  it('still runs the dare policy on open challenges', async () => {
    const giver = await makeUser(t)
    const res = await call(giver, 'POST', '/dares', { title: 'Chug a beer', description: 'Then steal a bike from the quad.', category: 'FUNNY' })
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe('DARE_POLICY_VIOLATION')
  })
})

describe('feed', () => {
  it('shows friends and own direct-dare clips and group-dare clips to members, newest first', async () => {
    const me = await makeUser(t)
    const friend = await makeUser(t)
    const stranger = await makeUser(t)
    const giver = await makeUser(t)
    await befriend(me, friend)
    await befriend(giver, friend)
    await befriend(giver, stranger)
    const direct = await postClip(friend, (await dareFriend(giver, friend)).id)
    const strangerClip = await postClip(stranger, (await dareFriend(giver, stranger)).id)
    const gid = await makeGroup(giver, [me, stranger])
    const groupClip = await postClip(stranger, (await dareGroup(giver, gid)).id)

    const all = (await call(me, 'GET', '/feed')).json()
    const ids = all.items.map((i: { id: string }) => i.id)
    expect(ids).toEqual([groupClip, direct])
    expect(ids).not.toContain(strangerClip)
    expect(all.items[0].clip.playback.hlsUrl).toBeTruthy()

    expect((await call(me, 'GET', '/feed?scope=friends')).json().items.map((i: { id: string }) => i.id)).toEqual([direct])
    expect((await call(me, 'GET', '/feed?scope=groups')).json().items.map((i: { id: string }) => i.id)).toEqual([groupClip])
    expect((await call(me, 'GET', `/feed?groupId=${gid}`)).json().items.map((i: { id: string }) => i.id)).toEqual([groupClip])
    // Strangers to the group and to the author see none of it.
    expect((await call(await makeUser(t), 'GET', '/feed')).json().items).toHaveLength(0)
    expect((await call(await makeUser(t), 'GET', `/feed?groupId=${gid}`)).statusCode).toBe(404)
  })

  it('paginates with a cursor and a hard page cap', async () => {
    const me = await makeUser(t)
    const friend = await makeUser(t)
    await befriend(me, friend)
    const posted: string[] = []
    for (let i = 0; i < 3; i++) {
      const giver = await makeUser(t)
      await befriend(giver, friend)
      posted.push(await postClip(friend, (await dareFriend(giver, friend)).id))
    }
    const page1 = (await call(me, 'GET', '/feed?limit=2')).json()
    expect(page1.items).toHaveLength(2)
    expect(page1.nextCursor).toBeTruthy()
    const page2 = (await call(me, 'GET', `/feed?limit=2&cursor=${page1.nextCursor}`)).json()
    expect(page2.items).toHaveLength(1)
    expect(page2.nextCursor).toBeNull()
    const seen = [...page1.items, ...page2.items].map((i: { id: string }) => i.id)
    expect([...seen].sort()).toEqual([...posted].sort())
    expect((await call(me, 'GET', '/feed?limit=500')).statusCode).toBe(400)
    expect((await call(me, 'GET', '/feed?scope=everyone')).statusCode).toBe(400)
  })

  it('is block-aware in both directions, for authors and dare-givers', async () => {
    const me = await makeUser(t)
    const friend = await makeUser(t)
    const giver = await makeUser(t)
    await befriend(me, friend)
    await befriend(giver, friend)
    await postClip(friend, (await dareFriend(giver, friend)).id)
    expect((await call(me, 'GET', '/feed')).json().items).toHaveLength(1)

    await t.db.block.create({ data: { blockerId: me.id, blockedId: giver.id } })
    expect((await call(me, 'GET', '/feed')).json().items).toHaveLength(0)
    await t.db.block.deleteMany({})

    await t.db.block.create({ data: { blockerId: friend.id, blockedId: me.id } })
    const feed = (await call(me, 'GET', '/feed')).json()
    expect(feed.items).toHaveLength(0)
  })

  it('hides clips of deleted users and requires authentication', async () => {
    const me = await makeUser(t)
    const friend = await makeUser(t)
    const giver = await makeUser(t)
    await befriend(me, friend)
    await befriend(giver, friend)
    const attemptId = await postClip(friend, (await dareFriend(giver, friend)).id)
    expect((await call(me, 'GET', `/attempts/${attemptId}`)).statusCode).toBe(200)
    await t.db.user.update({ where: { id: friend.id }, data: { deletedAt: new Date() } })
    expect((await call(me, 'GET', '/feed')).json().items).toHaveLength(0)
    expect((await call(null, 'GET', '/feed')).statusCode).toBe(401)
  })
})
