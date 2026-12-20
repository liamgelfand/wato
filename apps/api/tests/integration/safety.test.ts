import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sha256Hex } from '../../src/lib/crypto.js'
import { AccessTokens } from '../../src/services/access-token.js'
import { closeDueJuryCases, eligibleJurorIds, JURY_SIZE } from '../../src/services/jury.js'
import { FakeTextScreen, FakeVideoModeration } from '../../src/services/screening/fake.js'
import { signWebhook } from '../../src/services/media/webhook.js'
import { createTestApp, makeUser, uid, type TestApp, type TestUser } from '../helpers.js'

let t: TestApp
const video = new FakeVideoModeration()
beforeAll(async () => {
  t = await createTestApp({}, { screen: { text: new FakeTextScreen(), video } })
})
afterAll(async () => {
  await t.close()
})

type Method = 'GET' | 'POST' | 'DELETE'
const call = (user: TestUser | null, method: Method, url: string, payload?: unknown) =>
  t.app.inject({ method, url, headers: user ? user.headers : {}, ...(payload !== undefined && { payload: payload as object }) })

const befriend = (a: TestUser, b: TestUser) => t.db.friendship.create({ data: { requesterId: a.id, addresseeId: b.id, status: 'ACCEPTED' } })
const staff = async (role: 'MODERATOR' | 'ADMIN') => {
  const u = await makeUser(t)
  await t.db.user.update({ where: { id: u.id }, data: { role } })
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

/** A posted clip written straight to the DB. Direct dares need the author to be friends with viewers to appear in feeds. */
async function seedClip(author: TestUser, giver: TestUser, opts: { groupId?: string } = {}) {
  const dare = await t.db.dare.create({
    data: {
      giverId: giver.id,
      ...(opts.groupId ? { groupId: opts.groupId } : { targetUserId: author.id }),
      title: 'Sing the menu',
      description: 'Sing a dining hall menu like an opera star.',
      category: 'FUNNY',
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  })
  const attempt = await t.db.dareAttempt.create({
    data: { dareId: dare.id, userId: author.id, status: 'POSTED', postedAt: new Date() },
  })
  await t.db.clip.create({
    data: { attemptId: attempt.id, streamUid: `fake-${uid()}`, status: 'READY', uploadExpiresAt: new Date(), durationSec: 10, readyAt: new Date() },
  })
  return { dareId: dare.id, attemptId: attempt.id }
}

const feedIds = async (u: TestUser) => ((await call(u, 'GET', '/feed')).json().items as { id: string }[]).map((i) => i.id)

async function sessionFor(userId: string): Promise<TestUser> {
  const sessionId = randomUUID()
  await t.db.mobileRefreshToken.create({
    data: { userId, familyId: sessionId, tokenHash: sha256Hex(randomUUID()), expiresAt: new Date(Date.now() + 86_400_000) },
  })
  const token = await new AccessTokens(t.env).sign({ userId, sessionId })
  return { id: userId, email: '', username: '', password: '', token, sessionId, headers: { authorization: `Bearer ${token}` } }
}

const report = (u: TestUser, targetType: string, targetId: string, reason = 'HARASSMENT') =>
  call(u, 'POST', '/reports', { targetType, targetId, reason })

describe('reports', () => {
  it('reports a user, dare and clip once each, and dedupes repeats', async () => {
    const author = await makeUser(t)
    const viewer = await makeUser(t)
    await befriend(author, viewer)
    const { dareId, attemptId } = await seedClip(author, viewer)
    for (const [type, id] of [['USER', author.id], ['DARE', dareId], ['CLIP', attemptId]] as const) {
      // The viewer is the dare giver, so only USER and CLIP are theirs to report; DARE is their own content.
      const res = await report(viewer, type, id)
      if (type === 'DARE') expect(res.statusCode).toBe(400)
      else expect(res.statusCode, res.body).toBe(201)
    }
    const again = await report(viewer, 'CLIP', attemptId, 'SPAM')
    expect(again.statusCode).toBe(409)
    expect(again.json().error.code).toBe('ALREADY_REPORTED')
    expect(await t.db.safetyReport.count({ where: { reporterId: viewer.id } })).toBe(2)
  })

  it('refuses self reports, unknown targets and content the reporter cannot see (all look like 404 or 400)', async () => {
    const a = await makeUser(t)
    const stranger = await makeUser(t)
    const friend = await makeUser(t)
    await befriend(a, friend)
    const { dareId, attemptId } = await seedClip(a, friend)
    await t.db.block.createMany({ data: [{ blockerId: stranger.id, blockedId: a.id }, { blockerId: stranger.id, blockedId: friend.id }] })
    expect((await report(a, 'USER', a.id)).statusCode).toBe(400)
    expect((await report(a, 'USER', 'nope')).statusCode).toBe(404)
    expect((await report(stranger, 'DARE', dareId)).statusCode).toBe(404)
    expect((await report(stranger, 'CLIP', attemptId)).statusCode).toBe(404)
    expect((await call(a, 'POST', '/reports', { targetType: 'USER', targetId: friend.id, reason: 'BOGUS' })).statusCode).toBe(400)
    expect((await call(null, 'POST', '/reports', {})).statusCode).toBe(401)
  })

  it('cannot report a user who blocked you, but can report one you blocked', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await t.db.block.create({ data: { blockerId: b.id, blockedId: a.id } })
    expect((await report(a, 'USER', b.id)).statusCode).toBe(404)
    const c = await makeUser(t)
    await t.db.block.create({ data: { blockerId: a.id, blockedId: c.id } })
    expect((await report(a, 'USER', c.id)).statusCode).toBe(201)
  })

  it('rate limits reports per user', async () => {
    const reporter = await makeUser(t)
    let last = 0
    for (let i = 0; i < 21; i++) last = (await report(reporter, 'USER', 'missing-target')).statusCode
    expect(last).toBe(429)
  })

  it('hides a dare or clip automatically at the distinct-reporter threshold, audited, and keeps it for moderators', async () => {
    const author = await makeUser(t)
    const giver = await makeUser(t)
    const group = await makeGroup(giver, [author])
    const reporters = await Promise.all([makeUser(t), makeUser(t), makeUser(t)])
    for (const r of reporters) await t.db.groupMember.create({ data: { groupId: group, userId: r.id } })
    const { attemptId } = await seedClip(author, giver, { groupId: group })
    expect(await feedIds(reporters[0] as TestUser)).toContain(attemptId)
    for (const r of reporters.slice(0, 2)) expect((await report(r, 'CLIP', attemptId, 'NON_CONSENT')).statusCode).toBe(201)
    expect(await feedIds(reporters[0] as TestUser)).toContain(attemptId)
    expect((await report(reporters[2] as TestUser, 'CLIP', attemptId, 'NON_CONSENT')).statusCode).toBe(201)

    for (const viewer of [...reporters, giver]) expect(await feedIds(viewer)).not.toContain(attemptId)
    expect((await call(reporters[0] as TestUser, 'GET', `/attempts/${attemptId}`)).statusCode).toBe(404)
    expect((await call(author, 'GET', `/attempts/${attemptId}`)).statusCode).toBe(404)
    expect(await t.db.auditLog.count({ where: { action: 'AUTO_HIDE', targetId: attemptId } })).toBe(1)
  })
})

describe('moderation queue, roles and audit', () => {
  it('requires a staff role: users get 403, moderators cannot use admin routes', async () => {
    const user = await makeUser(t)
    const mod = await staff('MODERATOR')
    const admin = await staff('ADMIN')
    expect((await call(user, 'GET', '/moderation/reports')).statusCode).toBe(403)
    expect((await call(null, 'GET', '/moderation/reports')).statusCode).toBe(401)
    expect((await call(mod, 'GET', '/moderation/reports')).statusCode).toBe(200)
    expect((await call(mod, 'GET', '/moderation/audit-log')).statusCode).toBe(403)
    expect((await call(admin, 'GET', '/moderation/audit-log')).statusCode).toBe(200)
    expect((await call(mod, 'POST', `/moderation/users/${user.id}/ban`, {})).statusCode).toBe(403)
  })

  it('lists reports with priority and dismisses them, restoring an automatic hide', async () => {
    const author = await makeUser(t)
    const mod = await staff('MODERATOR')
    const reporters = await Promise.all([makeUser(t), makeUser(t), makeUser(t)])
    for (const r of reporters) await befriend(author, r)
    const giver = reporters[0] as TestUser
    const { attemptId } = await seedClip(author, giver)
    // Giver is a reporter's friend too; use the two others plus a third friend for the threshold.
    const third = await makeUser(t)
    await befriend(author, third)
    for (const r of [reporters[1], reporters[2], third] as TestUser[]) await report(r, 'CLIP', attemptId, 'NON_CONSENT')
    expect(await feedIds(third)).not.toContain(attemptId)

    const queue = (await call(mod, 'GET', '/moderation/reports?targetType=CLIP&priority=HIGH')).json()
    const mine = queue.items.filter((i: { targetId: string }) => i.targetId === attemptId)
    expect(mine).toHaveLength(3)
    expect(mine[0]).toMatchObject({ priority: 'HIGH', targetReportCount: 3, targetHidden: true, status: 'OPEN', automated: false })

    const res = await call(mod, 'POST', `/moderation/reports/${mine[0].id}/resolve`, { action: 'DISMISS' })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().hidden).toBe(false)
    expect(await t.db.safetyReport.count({ where: { targetId: attemptId, status: 'DISMISSED' } })).toBe(3)
    expect(await feedIds(third)).toContain(attemptId)
    expect((await call(mod, 'POST', `/moderation/reports/${mine[0].id}/resolve`, { action: 'DISMISS' })).statusCode).toBe(409)
    expect(await t.db.auditLog.findFirst({ where: { action: 'RESTORE', targetId: attemptId, actorId: mod.id } })).not.toBeNull()
  })

  it('takes down content, strikes and escalates: warn, suspend, ban; suspended users cannot post, banned users vanish', async () => {
    const offender = await makeUser(t)
    const friend = await makeUser(t)
    const mod = await staff('MODERATOR')
    await befriend(offender, friend)
    const clips = [await seedClip(offender, friend), await seedClip(offender, friend), await seedClip(offender, friend)]

    const first = await call(mod, 'POST', '/moderation/takedowns', { targetType: 'CLIP', targetId: clips[0]?.attemptId, reason: 'NON_CONSENT', strike: true })
    expect(first.json()).toMatchObject({ hidden: true, strikeIssued: true, userSuspendedUntil: null, userBanned: false })
    expect(await feedIds(friend)).not.toContain(clips[0]?.attemptId)
    expect(await feedIds(friend)).toContain(clips[1]?.attemptId)

    const second = await call(mod, 'POST', '/moderation/takedowns', { targetType: 'CLIP', targetId: clips[1]?.attemptId, reason: 'HARASSMENT', strike: true })
    expect(second.json().userSuspendedUntil).not.toBeNull()
    const blocked = await call(offender, 'POST', '/dares', {
      invite: { type: 'USER', userId: friend.id }, title: 'Sing the menu', description: 'Sing a dining hall menu like an opera star.', category: 'FUNNY',
    })
    expect(blocked.statusCode).toBe(403)
    expect(blocked.json().error.code).toBe('ACCOUNT_SUSPENDED')
    expect((await call(offender, 'GET', '/safety/status')).json().strikes).toHaveLength(2)

    const third = await call(mod, 'POST', '/moderation/takedowns', { targetType: 'CLIP', targetId: clips[2]?.attemptId, reason: 'HARASSMENT', strike: true })
    expect(third.json().userBanned).toBe(true)
    expect((await call(offender, 'GET', '/users/me')).statusCode).toBe(401) // sessions are revoked
    expect(await t.db.mobileRefreshToken.count({ where: { userId: offender.id, revokedAt: null } })).toBe(0)
    const after = await call(await sessionFor(offender.id), 'GET', '/users/me') // a fresh token is still refused
    expect(after.statusCode).toBe(403)
    expect(after.json().error.code).toBe('ACCOUNT_BANNED')
    expect(await feedIds(friend)).toEqual(expect.not.arrayContaining(clips.map((c) => c.attemptId)))
    expect((await call(friend, 'GET', `/users/${offender.username}`)).statusCode).toBe(404)

    const log = (await call(await staff('ADMIN'), 'GET', `/moderation/audit-log?targetId=${offender.id}`)).json().items as { action: string; actorId: string | null }[]
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(['STRIKE_ISSUE', 'USER_BAN']))
  })

  it('restores taken down content and protects staff and self from moderator action', async () => {
    const author = await makeUser(t)
    const friend = await makeUser(t)
    const mod = await staff('MODERATOR')
    const otherMod = await staff('MODERATOR')
    const admin = await staff('ADMIN')
    await befriend(author, friend)
    const { attemptId } = await seedClip(author, friend)
    await call(mod, 'POST', '/moderation/takedowns', { targetType: 'CLIP', targetId: attemptId, reason: 'OTHER' })
    expect(await feedIds(friend)).not.toContain(attemptId)
    expect((await call(mod, 'POST', '/moderation/restorations', { targetType: 'CLIP', targetId: attemptId })).statusCode).toBe(204)
    expect(await feedIds(friend)).toContain(attemptId)
    expect((await call(mod, 'POST', '/moderation/restorations', { targetType: 'CLIP', targetId: attemptId })).statusCode).toBe(409)

    const staffClip = await seedClip(otherMod, friend)
    expect((await call(mod, 'POST', '/moderation/takedowns', { targetType: 'CLIP', targetId: staffClip.attemptId, reason: 'OTHER' })).statusCode).toBe(403)
    expect((await call(admin, 'POST', '/moderation/takedowns', { targetType: 'CLIP', targetId: staffClip.attemptId, reason: 'OTHER' })).statusCode).toBe(200)
    const ownClip = await seedClip(mod, friend)
    expect((await call(mod, 'POST', '/moderation/takedowns', { targetType: 'CLIP', targetId: ownClip.attemptId, reason: 'OTHER' })).statusCode).toBe(403)
  })

  it('lets admins ban and unban', async () => {
    const admin = await staff('ADMIN')
    const user = await makeUser(t)
    expect((await call(admin, 'POST', `/moderation/users/${user.id}/ban`, { note: 'spam ring' })).statusCode).toBe(204)
    expect((await call(user, 'GET', '/users/me')).statusCode).toBe(401) // sessions were revoked by the ban
    expect((await call(await sessionFor(user.id), 'GET', '/users/me')).statusCode).toBe(403)
    expect((await call(admin, 'POST', `/moderation/users/${user.id}/unban`, {})).statusCode).toBe(204)
    expect((await call(await sessionFor(user.id), 'GET', '/users/me')).statusCode).toBe(200)
  })
})

describe('block and mute enforcement across every read path', () => {
  it('hides a blocked user (either direction) from feed, dares, attempts, friends, groups and profiles', async () => {
    const me = await makeUser(t)
    const foe = await makeUser(t)
    const other = await makeUser(t)
    await befriend(me, foe)
    await befriend(me, other)
    const group = await makeGroup(me, [foe, other])
    const foeClip = await seedClip(foe, me, { groupId: group })
    const foeDare = await t.db.dare.create({
      data: { giverId: foe.id, groupId: group, title: 'Juggle socks', description: 'Juggle three socks for ten seconds.', category: 'SKILL', expiresAt: new Date(Date.now() + 86_400_000) },
    })
    const foeFriendReq = await makeUser(t)
    await t.db.friendship.create({ data: { requesterId: foeFriendReq.id, addresseeId: me.id, status: 'PENDING' } })

    // Baseline: everything is visible before the block.
    expect(await feedIds(me)).toContain(foeClip.attemptId)
    expect((await call(me, 'GET', `/dares/${foeDare.id}`)).statusCode).toBe(200)

    await t.db.block.create({ data: { blockerId: me.id, blockedId: foe.id } })
    await t.db.friendship.deleteMany({ where: { OR: [{ requesterId: foe.id }, { addresseeId: foe.id }] } })
    await t.db.friendship.create({ data: { requesterId: foe.id, addresseeId: me.id, status: 'PENDING' } })

    for (const viewer of [me, foe]) {
      const counterpart = viewer === me ? foe : me
      expect(await feedIds(viewer), 'feed').not.toContain(foeClip.attemptId)
      const profile = await call(viewer, 'GET', `/users/${counterpart.username}`)
      expect(profile.statusCode, 'profile').toBe(404)
      const members = (await call(viewer, 'GET', `/groups/${group}/members`)).json().items as { user: { id: string } }[]
      expect(members.map((m) => m.user.id), 'group members').not.toContain(counterpart.id)
      const search = (await call(viewer, 'GET', `/friends/search?q=${counterpart.username}`)).json().items as { id: string }[]
      expect(search.map((u) => u.id), 'friend search').not.toContain(counterpart.id)
      const reqs = (await call(viewer, 'GET', '/friends/requests?direction=incoming')).json().items as { user: { id: string } }[]
      expect(reqs.map((r) => r.user.id), 'friend requests').not.toContain(counterpart.id)
    }
    expect(await feedIds(me)).not.toContain(foeClip.attemptId)
    expect((await call(me, 'GET', `/dares/${foeDare.id}`)).statusCode, 'dare by id').toBe(404)
    expect((await call(me, 'GET', `/attempts/${foeClip.attemptId}`)).statusCode, 'attempt by id (as dare giver)').toBe(404)
    const received = (await call(me, 'GET', '/dares?role=received')).json().items as { id: string }[]
    expect(received.map((d) => d.id), 'dare inbox').not.toContain(foeDare.id)
    const friends = (await call(me, 'GET', '/friends')).json().items as { user: { id: string } }[]
    expect(friends.map((f) => f.user.id), 'friends').not.toContain(foe.id)
    // Unrelated content is untouched.
    expect((await call(me, 'GET', `/users/${other.username}`)).statusCode).toBe(200)
  })

  it('mutes hide a user from your feed and dare inbox only, one way, without hiding their profile', async () => {
    const me = await makeUser(t)
    const noisy = await makeUser(t)
    const pal = await makeUser(t)
    await befriend(me, noisy)
    await befriend(me, pal)
    const group = await makeGroup(me, [noisy, pal])
    const noisyClip = await seedClip(noisy, me, { groupId: group })
    const palClip = await seedClip(pal, me, { groupId: group })
    const noisyDare = await t.db.dare.create({
      data: { giverId: noisy.id, groupId: group, title: 'Juggle socks', description: 'Juggle three socks for ten seconds.', category: 'SKILL', expiresAt: new Date(Date.now() + 86_400_000) },
    })

    const muted = await call(me, 'POST', '/mutes', { userId: noisy.id })
    expect(muted.statusCode, muted.body).toBe(201)
    expect((await call(me, 'POST', '/mutes', { userId: noisy.id })).statusCode).toBe(201) // idempotent
    expect((await call(me, 'POST', '/mutes', { userId: me.id })).statusCode).toBe(400)

    const feed = await feedIds(me)
    expect(feed).toContain(palClip.attemptId)
    expect(feed).not.toContain(noisyClip.attemptId)
    expect(((await call(me, 'GET', '/dares?role=received')).json().items as { id: string }[]).map((d) => d.id)).not.toContain(noisyDare.id)
    // The muted user is unaffected and does not learn about it.
    expect(await feedIds(noisy)).toContain(palClip.attemptId)
    expect((await call(me, 'GET', `/users/${noisy.username}`)).statusCode).toBe(200)
    expect((await call(me, 'GET', `/attempts/${noisyClip.attemptId}`)).statusCode).toBe(200)
    expect((await call(me, 'GET', '/mutes')).json().items.map((m: { user: { id: string } }) => m.user.id)).toEqual([noisy.id])

    expect((await call(me, 'DELETE', `/mutes/${noisy.id}`)).statusCode).toBe(204)
    expect((await call(me, 'DELETE', `/mutes/${noisy.id}`)).statusCode).toBe(204)
    expect(await feedIds(me)).toContain(noisyClip.attemptId)
  })
})

describe('appeals', () => {
  it('lets the completer appeal a removed clip once; a moderator overturns it', async () => {
    const author = await makeUser(t)
    const giver = await makeUser(t)
    const mod = await staff('MODERATOR')
    const group = await makeGroup(giver, [author])
    const { attemptId } = await seedClip(author, giver, { groupId: group })
    expect((await call(author, 'POST', `/attempts/${attemptId}/appeal`, { message: 'It was fine' })).statusCode).toBe(409)
    // A takedown (jury or moderator) moves the clip to REMOVED; the giver has no say.
    await t.db.dareAttempt.update({ where: { id: attemptId }, data: { status: 'REMOVED', decisionReason: 'JURY' } })

    expect((await call(giver, 'POST', `/attempts/${attemptId}/appeal`, { message: 'mine?' })).statusCode).toBe(404)
    const appeal = await call(author, 'POST', `/attempts/${attemptId}/appeal`, { message: 'It was exactly the dare' })
    expect(appeal.statusCode, appeal.body).toBe(201)
    expect((await call(author, 'POST', `/attempts/${attemptId}/appeal`, { message: 'again please' })).statusCode).toBe(409)

    const queue = (await call(mod, 'GET', '/moderation/appeals')).json().items as { id: string; attemptId: string }[]
    expect(queue.some((a) => a.attemptId === attemptId)).toBe(true)
    expect((await call(mod, 'POST', `/moderation/appeals/${appeal.json().id}/resolve`, { decision: 'OVERTURN' })).statusCode).toBe(204)
    expect((await t.db.dareAttempt.findUniqueOrThrow({ where: { id: attemptId } })).status).toBe('POSTED')
    expect((await call(author, 'GET', '/appeals')).json().items[0]).toMatchObject({ status: 'OVERTURNED' })
    expect((await call(mod, 'POST', `/moderation/appeals/${appeal.json().id}/resolve`, { decision: 'UPHOLD' })).statusCode).toBe(409)
  })

  it('overturning a strike appeal revokes the strike, lifts the suspension and restores the content', async () => {
    const offender = await makeUser(t)
    const friend = await makeUser(t)
    const mod = await staff('MODERATOR')
    await befriend(offender, friend)
    const a = await seedClip(offender, friend)
    const b = await seedClip(offender, friend)
    for (const c of [a, b]) await call(mod, 'POST', '/moderation/takedowns', { targetType: 'CLIP', targetId: c.attemptId, reason: 'OTHER', strike: true })
    const status = (await call(offender, 'GET', '/safety/status')).json()
    expect(status.suspendedUntil).not.toBeNull()
    const latest = status.strikes[0] as { id: string }

    const appeal = await call(offender, 'POST', '/appeals', { strikeId: latest.id, message: 'This was a mistake' })
    expect(appeal.statusCode, appeal.body).toBe(201)
    expect((await call(offender, 'POST', '/appeals', { strikeId: latest.id, message: 'twice' })).statusCode).toBe(409)
    expect((await call(offender, 'POST', '/appeals', { strikeId: 'nope', message: 'bad id' })).statusCode).toBe(404)
    expect((await call(mod, 'POST', `/moderation/appeals/${appeal.json().id}/resolve`, { decision: 'OVERTURN' })).statusCode).toBe(204)

    const after = (await call(offender, 'GET', '/safety/status')).json()
    expect(after.suspendedUntil).toBeNull()
    expect(after.strikes.filter((s: { active: boolean }) => s.active)).toHaveLength(1)
    expect(await feedIds(friend)).toContain(b.attemptId)
  })
})

describe('pre-post screening', () => {
  it('blocks dare text outright and holds borderline text in the queue', async () => {
    const a = await makeUser(t)
    const b = await makeUser(t)
    await befriend(a, b)
    const dare = (description: string) =>
      call(a, 'POST', '/dares', { invite: { type: 'USER', userId: b.id }, title: 'Silly dare', description, category: 'FUNNY' })
    const blocked = await dare('Tell everyone to kys loudly')
    expect(blocked.statusCode).toBe(422)
    expect(blocked.json().error.code).toBe('CONTENT_BLOCKED')
    const review = await dare('Say i will find you in a funny voice')
    expect(review.statusCode, review.body).toBe(201)
    expect(await t.db.safetyReport.count({ where: { targetType: 'DARE', targetId: review.json().id, reporterId: null, status: 'OPEN' } })).toBe(1)
  })

  const webhook = (uidValue: string) => {
    const raw = JSON.stringify({ uid: uidValue, readyToStream: true, duration: 12, status: { state: 'ready' } })
    return t.app.inject({
      method: 'POST',
      url: '/webhooks/stream',
      headers: { 'content-type': 'application/json', 'webhook-signature': signWebhook(t.env.STREAM_WEBHOOK_SECRET ?? '', raw, Math.floor(Date.now() / 1000)) },
      payload: raw,
    })
  }
  async function startClip() {
    const author = await makeUser(t)
    const giver = await makeUser(t)
    await befriend(author, giver)
    const dare = await call(giver, 'POST', '/dares', { invite: { type: 'USER', userId: author.id }, title: 'Silly dare', description: 'Sing the dining hall menu.', category: 'FUNNY' })
    const started = await call(author, 'POST', `/dares/${dare.json().id}/attempts`, {})
    const attemptId = started.json().attempt.id as string
    return { author, giver, attemptId, streamUid: (await t.db.clip.findUniqueOrThrow({ where: { attemptId } })).streamUid }
  }

  it('rejects a clip the video provider blocks, holds one it flags and fails closed on provider errors', async () => {
    const blocked = await startClip()
    video.verdicts.set(blocked.streamUid, { verdict: 'BLOCK', labels: ['nudity'] })
    expect((await webhook(blocked.streamUid)).statusCode).toBe(204)
    expect(await t.db.clip.findUniqueOrThrow({ where: { attemptId: blocked.attemptId } })).toMatchObject({ status: 'REJECTED', failureCode: 'SCREEN_BLOCKED' })
    expect(await feedIds(blocked.giver)).not.toContain(blocked.attemptId)

    for (const scripted of [{ verdict: 'REVIEW' as const, labels: ['violence'] }, new Error('provider down')]) {
      const held = await startClip()
      video.verdicts.set(held.streamUid, scripted)
      expect((await webhook(held.streamUid)).statusCode).toBe(204)
      const row = await t.db.dareAttempt.findUniqueOrThrow({ where: { id: held.attemptId } })
      expect(row.hiddenAt).not.toBeNull()
      expect(await feedIds(held.giver)).not.toContain(held.attemptId)
      expect(await t.db.safetyReport.count({ where: { targetType: 'CLIP', targetId: held.attemptId, reporterId: null, status: 'OPEN' } })).toBe(1)
    }

    const fine = await startClip()
    expect((await webhook(fine.streamUid)).statusCode).toBe(204)
    expect(await feedIds(fine.giver)).toContain(fine.attemptId)
  })
})

describe('blind jury', () => {
  /** An isolated campus so jurors, exclusions and eligibility are fully controlled. */
  async function juryWorld(poolSize = 9) {
    const campus = await t.db.campus.create({ data: { name: `Test U ${uid()}`, slug: `test-${uid()}`, emailDomains: [`${uid()}.test`], country: 'US' } })
    const make = async () => {
      const u = await makeUser(t, { campus: null })
      await t.db.user.update({ where: { id: u.id }, data: { campusId: campus.id, eduVerifiedAt: new Date() } })
      return u
    }
    const author = await make()
    const giver = await make()
    const authorFriend = await make()
    const giverFriend = await make()
    const blocker = await make()
    await befriend(author, authorFriend)
    await befriend(giverFriend, giver)
    await t.db.block.create({ data: { blockerId: blocker.id, blockedId: author.id } })
    const pool = await Promise.all(Array.from({ length: poolSize }, make))
    const clip = await seedClip(author, giver)
    return { campus, author, giver, authorFriend, giverFriend, blocker, pool, ...clip }
  }

  async function openCase(mod: TestUser, attemptId: string) {
    const res = await call(mod, 'POST', '/moderation/jury-cases', { attemptId })
    expect(res.statusCode, res.body).toBe(201)
    const caseId = res.json().id as string
    const assignments = await t.db.juryAssignment.findMany({ where: { caseId } })
    return { caseId, jurors: await Promise.all(assignments.map((a) => sessionFor(a.jurorId))) }
  }

  it('draws a random jury that excludes participants, their friends and anyone blocked, and never leaves the campus', async () => {
    const w = await juryWorld()
    const eligible = await eligibleJurorIds({ db: t.db, now: () => new Date() } as never, w.attemptId)
    const excluded = [w.author, w.giver, w.authorFriend, w.giverFriend, w.blocker].map((u) => u.id)
    expect(eligible.sort()).toEqual(w.pool.map((u) => u.id).sort())
    expect(eligible.some((id) => excluded.includes(id))).toBe(false)

    const mod = await staff('MODERATOR')
    const { caseId, jurors } = await openCase(mod, w.attemptId)
    expect(jurors).toHaveLength(JURY_SIZE)
    expect(new Set(jurors.map((j) => j.id)).size).toBe(JURY_SIZE)
    expect(jurors.every((j) => w.pool.some((p) => p.id === j.id))).toBe(true)
    expect((await call(mod, 'POST', '/moderation/jury-cases', { attemptId: w.attemptId })).statusCode).toBe(409)
    expect(caseId).toBeTruthy()
  })

  it('needs enough eligible jurors', async () => {
    const w = await juryWorld(2)
    const res = await call(await staff('MODERATOR'), 'POST', '/moderation/jury-cases', { attemptId: w.attemptId })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('NOT_ENOUGH_JURORS')
  })

  it('is blind: jurors see their own vote only, outsiders see nothing, and votes need a reason to reject', async () => {
    const w = await juryWorld()
    const mod = await staff('MODERATOR')
    const { caseId, jurors } = await openCase(mod, w.attemptId)
    const [j1, j2] = jurors as [TestUser, TestUser]

    const list = await call(j1, 'GET', '/jury/cases')
    expect(list.json().items.map((i: { id: string }) => i.id)).toContain(caseId)
    expect(JSON.stringify(list.json())).not.toMatch(/tally|outcome|weight|jurorId|votes/)
    expect((await call(w.pool.find((p) => !jurors.some((j) => j.id === p.id)) as TestUser, 'GET', `/jury/cases/${caseId}`)).statusCode).toBe(404)
    expect((await call(w.author, 'GET', `/jury/cases/${caseId}`)).statusCode).toBe(404)

    expect((await call(j1, 'POST', `/jury/cases/${caseId}/vote`, { vote: 'REJECT' })).statusCode).toBe(400)
    expect((await call(j1, 'POST', `/jury/cases/${caseId}/vote`, { vote: 'REJECT', reasonCode: 'FAKED_OR_EDITED' })).statusCode).toBe(204)
    expect((await call(j1, 'POST', `/jury/cases/${caseId}/vote`, { vote: 'VERIFY' })).statusCode).toBe(409)
    const mine = await call(j1, 'GET', `/jury/cases/${caseId}`)
    expect(mine.json().myVote).toBe('REJECT')
    expect(JSON.stringify(mine.json())).not.toMatch(/tally|outcome|weight|jurorId/)
    expect((await call(j2, 'GET', `/jury/cases/${caseId}`)).json().myVote).toBeNull()
    expect((await call(w.author, 'POST', `/jury/cases/${caseId}/vote`, { vote: 'VERIFY' })).statusCode).toBe(404)
  })

  it('one rejection never changes the clip; the majority does, and reputation tracks agreement', async () => {
    const w = await juryWorld()
    const mod = await staff('MODERATOR')
    const { caseId, jurors } = await openCase(mod, w.attemptId)
    const reject = { vote: 'REJECT', reasonCode: 'NOT_THE_DARE' }
    await call(jurors[0] as TestUser, 'POST', `/jury/cases/${caseId}/vote`, reject)
    for (const j of jurors.slice(1, 4)) await call(j, 'POST', `/jury/cases/${caseId}/vote`, { vote: 'VERIFY' })
    // One rejection, three verifications, one juror still out: still open and the clip is untouched.
    expect((await t.db.juryCase.findUniqueOrThrow({ where: { id: caseId } })).status).toBe('OPEN')
    expect((await t.db.dareAttempt.findUniqueOrThrow({ where: { id: w.attemptId } })).status).toBe('POSTED')
    await call(jurors[4] as TestUser, 'POST', `/jury/cases/${caseId}/vote`, { vote: 'VERIFY' })

    const closed = await t.db.juryCase.findUniqueOrThrow({ where: { id: caseId } })
    expect(closed).toMatchObject({ status: 'CLOSED', outcome: 'VERIFIED' })
    expect((await t.db.dareAttempt.findUniqueOrThrow({ where: { id: w.attemptId } })).status).toBe('POSTED')
    expect(await feedIds(w.authorFriend)).toContain(w.attemptId)
    const reps = await t.db.voterReputation.findMany({ where: { userId: { in: jurors.map((j) => j.id) } } })
    expect(reps).toHaveLength(5)
    expect(reps.find((r) => r.userId === jurors[0]?.id)).toMatchObject({ voted: 1, agreed: 0 })
    expect(reps.find((r) => r.userId === jurors[1]?.id)).toMatchObject({ voted: 1, agreed: 1 })
    expect((await call(jurors[0] as TestUser, 'GET', `/jury/cases/${caseId}`)).statusCode).toBe(404)
  })

  it('a rejecting majority disputes the clip; low-reputation jurors count for less', async () => {
    const w = await juryWorld()
    const mod = await staff('MODERATOR')
    const { caseId, jurors } = await openCase(mod, w.attemptId)
    // Two jurors with a poor record carry the minimum weight; three good ones decide.
    for (const j of jurors.slice(0, 2)) await t.db.voterReputation.create({ data: { userId: j.id, voted: 20, agreed: 2 } })
    const votes = ['VERIFY', 'VERIFY', 'REJECT', 'REJECT', 'REJECT'] as const
    for (const [i, j] of jurors.entries()) {
      await call(j, 'POST', `/jury/cases/${caseId}/vote`, votes[i] === 'VERIFY' ? { vote: 'VERIFY' } : { vote: 'REJECT', reasonCode: 'NOT_VISIBLE' })
    }
    expect(await t.db.juryCase.findUniqueOrThrow({ where: { id: caseId } })).toMatchObject({ status: 'CLOSED', outcome: 'REJECTED' })
    expect(await t.db.dareAttempt.findUniqueOrThrow({ where: { id: w.attemptId } })).toMatchObject({ status: 'REMOVED', decisionReason: 'JURY' })
    expect(await feedIds(w.authorFriend)).not.toContain(w.attemptId)
    const weights = await t.db.juryAssignment.findMany({ where: { caseId }, orderBy: { votedAt: 'asc' } })
    expect(weights[0]?.weight).toBeLessThan(1)
    expect(weights[4]?.weight).toBe(1)
    // Jurors who diverged (the two low-rep verifiers) lose ground; the agreeing three gain it.
    expect(await t.db.voterReputation.findUniqueOrThrow({ where: { userId: jurors[0]?.id } })).toMatchObject({ voted: 21, agreed: 2 })
    expect(await t.db.voterReputation.findUniqueOrThrow({ where: { userId: jurors[4]?.id } })).toMatchObject({ voted: 1, agreed: 1 })
  })

  it('revokes voting rights from repeat abusers and excludes them from future juries', async () => {
    const w = await juryWorld()
    const mod = await staff('MODERATOR')
    const { caseId, jurors } = await openCase(mod, w.attemptId)
    const abuser = jurors[0] as TestUser
    await t.db.voterReputation.create({ data: { userId: abuser.id, voted: 12, agreed: 1 } })
    await call(abuser, 'POST', `/jury/cases/${caseId}/vote`, { vote: 'REJECT', reasonCode: 'OTHER' })
    for (const j of jurors.slice(1)) await call(j, 'POST', `/jury/cases/${caseId}/vote`, { vote: 'VERIFY' })
    expect((await t.db.voterReputation.findUniqueOrThrow({ where: { userId: abuser.id } })).revokedAt).not.toBeNull()
    const next = await seedClip(w.author, w.giver)
    const eligible = await eligibleJurorIds({ db: t.db, now: () => new Date() } as never, next.attemptId)
    expect(eligible).not.toContain(abuser.id)
    expect(await t.db.auditLog.count({ where: { action: 'VOTING_REVOKED', targetId: abuser.id } })).toBe(1)
  })

  it('closes expired cases: no quorum leaves the clip alone, a quorum decides', async () => {
    const w = await juryWorld()
    const mod = await staff('MODERATOR')
    const { caseId, jurors } = await openCase(mod, w.attemptId)
    await call(jurors[0] as TestUser, 'POST', `/jury/cases/${caseId}/vote`, { vote: 'REJECT', reasonCode: 'UNSAFE' })
    await t.db.juryCase.update({ where: { id: caseId }, data: { expiresAt: new Date(Date.now() - 1000) } })
    expect((await call(jurors[1] as TestUser, 'POST', `/jury/cases/${caseId}/vote`, { vote: 'VERIFY' })).statusCode).toBe(404)
    await closeDueJuryCases({ db: t.db, now: () => new Date() } as never)
    expect(await t.db.juryCase.findUniqueOrThrow({ where: { id: caseId } })).toMatchObject({ status: 'NO_QUORUM', outcome: null })
    expect((await t.db.dareAttempt.findUniqueOrThrow({ where: { id: w.attemptId } })).status).toBe('POSTED')
    expect(await t.db.voterReputation.count({ where: { userId: jurors[0]?.id } })).toBe(0)

    // An expired, unsettled case no longer blocks a new one.
    const stale = await openCase(mod, w.attemptId)
    await t.db.juryCase.update({ where: { id: stale.caseId }, data: { expiresAt: new Date(Date.now() - 1000) } })
    const second = await openCase(mod, w.attemptId)
    expect((await t.db.juryCase.findUniqueOrThrow({ where: { id: stale.caseId } })).status).toBe('NO_QUORUM')
    expect((await call(mod, 'POST', '/moderation/jury-cases/close-due')).json()).toHaveProperty('closed')
    for (const j of second.jurors.slice(0, 3)) await call(j, 'POST', `/jury/cases/${second.caseId}/vote`, { vote: 'REJECT', reasonCode: 'NOT_THE_DARE' })
    await t.db.juryCase.update({ where: { id: second.caseId }, data: { expiresAt: new Date(Date.now() - 1000) } })
    await closeDueJuryCases({ db: t.db, now: () => new Date() } as never)
    expect(await t.db.juryCase.findUniqueOrThrow({ where: { id: second.caseId } })).toMatchObject({ status: 'CLOSED', outcome: 'REJECTED' })
  })
})
