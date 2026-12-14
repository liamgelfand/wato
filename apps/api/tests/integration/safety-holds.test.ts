import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sha256Hex } from '../../src/lib/crypto.js'
import { AccessTokens } from '../../src/services/access-token.js'
import { closeJuryCase } from '../../src/services/jury.js'
import { createTestApp, makeUser, uid, type TestApp, type TestUser } from '../helpers.js'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => {
  await t.close()
})

type Method = 'GET' | 'POST'
const call = (user: TestUser | null, method: Method, url: string, payload?: unknown) =>
  t.app.inject({ method, url, headers: user ? user.headers : {}, ...(payload !== undefined && { payload: payload as object }) })
const befriend = (a: TestUser, b: TestUser) => t.db.friendship.create({ data: { requesterId: a.id, addresseeId: b.id, status: 'ACCEPTED' } })
const staff = async (role: 'MODERATOR' | 'ADMIN') => {
  const u = await makeUser(t)
  await t.db.user.update({ where: { id: u.id }, data: { role } })
  return u
}

async function seedClip(author: TestUser, giver: TestUser) {
  const dare = await t.db.dare.create({
    data: {
      giverId: giver.id,
      targetUserId: author.id,
      title: 'Sing the menu',
      description: 'Sing a dining hall menu like an opera star.',
      category: 'FUNNY',
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  })
  const attempt = await t.db.dareAttempt.create({ data: { dareId: dare.id, userId: author.id, status: 'CONFIRMED', postedAt: new Date() } })
  await t.db.clip.create({
    data: { attemptId: attempt.id, streamUid: `fake-${uid()}`, status: 'READY', uploadExpiresAt: new Date(), durationSec: 10, readyAt: new Date() },
  })
  return { dareId: dare.id, attemptId: attempt.id }
}

async function sessionFor(userId: string): Promise<TestUser> {
  const sessionId = randomUUID()
  await t.db.mobileRefreshToken.create({
    data: { userId, familyId: sessionId, tokenHash: sha256Hex(randomUUID()), expiresAt: new Date(Date.now() + 86_400_000) },
  })
  const token = await new AccessTokens(t.env).sign({ userId, sessionId })
  return { id: userId, email: '', username: '', password: '', token, sessionId, headers: { authorization: `Bearer ${token}` } }
}

const feedIds = async (u: TestUser) => ((await call(u, 'GET', '/feed')).json().items as { id: string }[]).map((i) => i.id)
const hidden = async (id: string) => (await t.db.dareAttempt.findUniqueOrThrow({ where: { id } })).hiddenAt !== null

describe('jury access and takedown', () => {
  async function jurySetup() {
    const campus = await t.db.campus.create({ data: { name: `Test U ${uid()}`, slug: `test-${uid()}`, emailDomains: [`${uid()}.test`], country: 'US' } })
    const make = async () => {
      const u = await makeUser(t, { campus: null })
      await t.db.user.update({ where: { id: u.id }, data: { campusId: campus.id, eduVerifiedAt: new Date() } })
      return u
    }
    const author = await make()
    const giver = await make()
    await Promise.all(Array.from({ length: 6 }, make))
    const clip = await seedClip(author, giver)
    const mod = await staff('MODERATOR')
    const opened = await call(mod, 'POST', '/moderation/jury-cases', { attemptId: clip.attemptId })
    expect(opened.statusCode, opened.body).toBe(201)
    const caseId = opened.json().id as string
    const jurors = await Promise.all((await t.db.juryAssignment.findMany({ where: { caseId } })).map((a) => sessionFor(a.jurorId)))
    return { author, giver, mod, caseId, jurors, ...clip }
  }

  it('shows jurors a minimal clip view with no participants, and nothing once the clip is taken down', async () => {
    const w = await jurySetup()
    const [j, other] = w.jurors as [TestUser, TestUser]
    const view = await call(j, 'GET', `/jury/cases/${w.caseId}`)
    expect(view.statusCode, view.body).toBe(200)
    expect(Object.keys(view.json()).sort()).toEqual(['clip', 'dare', 'expiresAt', 'id', 'myVote'])
    for (const secret of [w.author.id, w.author.username, w.giver.id, w.giver.username, w.attemptId, w.dareId]) expect(view.body).not.toContain(secret)

    expect((await call(w.mod, 'POST', '/moderation/takedowns', { targetType: 'CLIP', targetId: w.attemptId, reason: 'NON_CONSENT' })).statusCode).toBe(200)
    // The case resolves cleanly: no outcome, no reputation, and the jury never touched the clip.
    expect(await t.db.juryCase.findUniqueOrThrow({ where: { id: w.caseId } })).toMatchObject({ status: 'NO_QUORUM', outcome: null })
    expect(await t.db.voterReputation.count({ where: { userId: { in: w.jurors.map((x) => x.id) } } })).toBe(0)
    expect((await t.db.dareAttempt.findUniqueOrThrow({ where: { id: w.attemptId } })).status).toBe('CONFIRMED')

    // Hidden content cannot be retrieved or confirmed: the same 404 as a case that never existed.
    const missing = await call(j, 'GET', '/jury/cases/does-not-exist')
    for (const res of [await call(j, 'GET', `/jury/cases/${w.caseId}`), await call(other, 'POST', `/jury/cases/${w.caseId}/vote`, { vote: 'VERIFY' })]) {
      expect(res.statusCode).toBe(404)
      expect(res.json().error.code).toBe(missing.json().error.code)
    }
    expect((await call(j, 'GET', '/jury/cases')).json().items).toEqual([])
    expect((await call(w.mod, 'POST', '/moderation/jury-cases', { attemptId: w.attemptId })).statusCode).toBe(409)
  })

  it('hides a case from jurors and outsiders when the whole dare is hidden, and closes it without a verdict', async () => {
    const w = await jurySetup()
    await t.db.contentHold.create({ data: { targetType: 'DARE', targetId: w.dareId, source: 'MODERATOR' } })
    await t.db.dare.update({ where: { id: w.dareId }, data: { hiddenAt: new Date() } })
    const outsider = await makeUser(t)
    expect((await call(w.jurors[0] as TestUser, 'GET', `/jury/cases/${w.caseId}`)).statusCode).toBe(404)
    expect((await call(outsider, 'GET', `/jury/cases/${w.caseId}`)).statusCode).toBe(404)
    expect((await call(w.jurors[0] as TestUser, 'GET', '/jury/cases')).json().items).toEqual([])
    await closeJuryCase({ db: t.db, now: () => new Date() } as never, w.caseId)
    expect(await t.db.juryCase.findUniqueOrThrow({ where: { id: w.caseId } })).toMatchObject({ status: 'NO_QUORUM', outcome: null })
  })

  it('voids open cases when a dare is taken down through moderation', async () => {
    const w = await jurySetup()
    expect((await call(w.mod, 'POST', '/moderation/takedowns', { targetType: 'DARE', targetId: w.dareId, reason: 'OTHER' })).statusCode).toBe(200)
    expect((await t.db.juryCase.findUniqueOrThrow({ where: { id: w.caseId } })).status).toBe('NO_QUORUM')
    expect((await call(w.jurors[1] as TestUser, 'POST', `/jury/cases/${w.caseId}/vote`, { vote: 'VERIFY' })).statusCode).toBe(404)
  })
})

describe('strike appeals restore only what the strike hid', () => {
  it('releases the strike hold but keeps content hidden for any other reason', async () => {
    const offender = await makeUser(t)
    const friend = await makeUser(t)
    const mod = await staff('MODERATOR')
    await befriend(offender, friend)
    const only = await seedClip(offender, friend) // hidden only by one strike
    const doubled = await seedClip(offender, friend) // a strike, then a moderator takedown as well
    const twoStrikes = await seedClip(offender, friend) // two strikes on the same clip
    const unrelated = await seedClip(offender, friend) // a takedown with no strike
    const reported = await seedClip(offender, friend) // a strike, plus an automatic report hold

    const strike = async (attemptId: string) => {
      const res = await call(mod, 'POST', '/moderation/takedowns', { targetType: 'CLIP', targetId: attemptId, reason: 'OTHER', strike: true })
      expect(res.statusCode, res.body).toBe(200)
      return (await t.db.strike.findFirstOrThrow({ where: { userId: offender.id, targetId: attemptId }, orderBy: { createdAt: 'desc' } })).id
    }
    const overturn = async (strikeId: string) => {
      const appeal = await call(offender, 'POST', '/appeals', { strikeId, message: 'This was a mistake' })
      expect(appeal.statusCode, appeal.body).toBe(201)
      expect((await call(mod, 'POST', `/moderation/appeals/${appeal.json().id}/resolve`, { decision: 'OVERTURN' })).statusCode).toBe(204)
    }

    // Keep the offender below the ban threshold: strikes are revoked as we go, so seed them one at a time.
    const sOnly = await strike(only.attemptId)
    await overturn(sOnly)
    expect(await hidden(only.attemptId)).toBe(false)
    expect(await feedIds(friend)).toContain(only.attemptId)

    const sDoubled = await strike(doubled.attemptId)
    await call(mod, 'POST', '/moderation/takedowns', { targetType: 'CLIP', targetId: doubled.attemptId, reason: 'OTHER' })
    await overturn(sDoubled)
    expect(await hidden(doubled.attemptId), 'moderator takedown still applies').toBe(true)

    await call(mod, 'POST', '/moderation/takedowns', { targetType: 'CLIP', targetId: unrelated.attemptId, reason: 'OTHER' })
    const sReported = await strike(reported.attemptId)
    await t.db.contentHold.create({ data: { targetType: 'CLIP', targetId: reported.attemptId, source: 'AUTO_REPORTS' } })
    await overturn(sReported)
    expect(await hidden(reported.attemptId), 'report hold still applies').toBe(true)

    const sTwoA = await strike(twoStrikes.attemptId)
    const sTwoB = await strike(twoStrikes.attemptId)
    await overturn(sTwoA)
    expect(await hidden(twoStrikes.attemptId), 'the second strike still applies').toBe(true)
    await overturn(sTwoB)
    expect(await hidden(twoStrikes.attemptId), 'last strike hold released').toBe(false)

    // Content hidden for other reasons was never restored by any of the above.
    expect(await hidden(unrelated.attemptId)).toBe(true)
    expect(await hidden(doubled.attemptId)).toBe(true)
    expect(await hidden(reported.attemptId)).toBe(true)
    const feed = await feedIds(friend)
    expect(feed).toEqual(expect.arrayContaining([only.attemptId, twoStrikes.attemptId]))
    for (const c of [doubled, unrelated, reported]) expect(feed).not.toContain(c.attemptId)
  })

  it('lifts only automatic holds when reports are dismissed, not a moderator takedown', async () => {
    const author = await makeUser(t)
    const mod = await staff('MODERATOR')
    const friends = await Promise.all([makeUser(t), makeUser(t), makeUser(t), makeUser(t)])
    for (const f of friends) await befriend(author, f)
    const { attemptId } = await seedClip(author, friends[0] as TestUser)
    for (const f of friends.slice(1)) {
      expect((await call(f, 'POST', '/reports', { targetType: 'CLIP', targetId: attemptId, reason: 'HARASSMENT' })).statusCode).toBe(201)
    }
    expect(await hidden(attemptId)).toBe(true) // automatic hold at the threshold
    await call(mod, 'POST', '/moderation/takedowns', { targetType: 'CLIP', targetId: attemptId, reason: 'OTHER' })
    const queue = (await call(mod, 'GET', '/moderation/reports?targetType=CLIP')).json().items as { id: string; targetId: string }[]
    const mine = queue.find((q) => q.targetId === attemptId)
    const res = await call(mod, 'POST', `/moderation/reports/${mine?.id}/resolve`, { action: 'DISMISS' })
    expect(res.json().hidden).toBe(true)
    expect(await hidden(attemptId)).toBe(true)
    expect((await call(mod, 'POST', '/moderation/restorations', { targetType: 'CLIP', targetId: attemptId })).statusCode).toBe(204)
    expect(await hidden(attemptId)).toBe(false)
  })
})

describe('moderator protections and ban lifting', () => {
  it('stops moderators dismissing reports on their own content or on staff content', async () => {
    const mod = await staff('MODERATOR')
    const otherMod = await staff('MODERATOR')
    const admin = await staff('ADMIN')
    const friends = await Promise.all([makeUser(t), makeUser(t), makeUser(t), makeUser(t)])
    for (const owner of [mod, otherMod]) {
      for (const f of friends) await befriend(owner, f)
    }
    for (const owner of [mod, otherMod]) {
      const { attemptId } = await seedClip(owner, friends[0] as TestUser)
      for (const f of friends.slice(1)) await call(f, 'POST', '/reports', { targetType: 'CLIP', targetId: attemptId, reason: 'HARASSMENT' })
      expect(await hidden(attemptId)).toBe(true)
      const queue = (await call(admin, 'GET', '/moderation/reports?targetType=CLIP')).json().items as { id: string; targetId: string }[]
      const reportId = queue.find((q) => q.targetId === attemptId)?.id
      const res = await call(mod, 'POST', '/moderation/reports/' + reportId + '/resolve', { action: 'DISMISS' })
      expect(res.statusCode, res.body).toBe(403)
      expect(await hidden(attemptId)).toBe(true)
      if (owner === otherMod) {
        expect((await call(admin, 'POST', '/moderation/reports/' + reportId + '/resolve', { action: 'DISMISS' })).statusCode).toBe(200)
        expect(await hidden(attemptId)).toBe(false)
      }
    }
  })

  it('lifts a strike-caused ban when an earlier strike is overturned, but never an admin ban', async () => {
    const offender = await makeUser(t)
    const friend = await makeUser(t)
    const mod = await staff('MODERATOR')
    const admin = await staff('ADMIN')
    await befriend(offender, friend)
    const strikes: string[] = []
    for (let i = 0; i < 2; i++) {
      const { attemptId } = await seedClip(offender, friend)
      await call(mod, 'POST', '/moderation/takedowns', { targetType: 'CLIP', targetId: attemptId, reason: 'OTHER', strike: true })
      strikes.push((await t.db.strike.findFirstOrThrow({ where: { userId: offender.id, targetId: attemptId } })).id)
    }
    const appeal = await call(offender, 'POST', '/appeals', { strikeId: strikes[0], message: 'This was a mistake' })
    expect(appeal.statusCode, appeal.body).toBe(201)
    const third = await seedClip(offender, friend)
    const banned = await call(mod, 'POST', '/moderation/takedowns', { targetType: 'CLIP', targetId: third.attemptId, reason: 'OTHER', strike: true })
    expect(banned.json().userBanned).toBe(true)

    expect((await call(mod, 'POST', '/moderation/appeals/' + appeal.json().id + '/resolve', { decision: 'OVERTURN' })).statusCode).toBe(204)
    expect((await t.db.user.findUniqueOrThrow({ where: { id: offender.id } })).bannedAt).toBeNull()

    // An admin ban is not touched by strike appeals.
    const other = await makeUser(t)
    await call(admin, 'POST', '/moderation/users/' + other.id + '/ban', { note: 'spam ring' })
    const s = await t.db.strike.create({ data: { userId: other.id, reason: 'OTHER', expiresAt: new Date(Date.now() + 86_400_000) } })
    const a2 = await t.db.appeal.create({ data: { userId: other.id, kind: 'MODERATION', strikeId: s.id, message: 'please' } })
    expect((await call(mod, 'POST', '/moderation/appeals/' + a2.id + '/resolve', { decision: 'OVERTURN' })).statusCode).toBe(204)
    expect((await t.db.user.findUniqueOrThrow({ where: { id: other.id } })).bannedAt).not.toBeNull()
  })
})
