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

async function createGroup(owner: TestUser, extra: Record<string, unknown> = {}) {
  const res = await call(owner, 'POST', '/groups', { name: `Crew ${uid()}`, ...extra })
  expect(res.statusCode, res.body).toBe(201)
  return res.json() as { id: string; slug: string; myRole: string; memberCount: number }
}

async function joinViaInvite(owner: TestUser, groupId: string, joiner: TestUser, body: Record<string, unknown> = {}) {
  const invite = await call(owner, 'POST', `/groups/${groupId}/invites`, body)
  expect(invite.statusCode, invite.body).toBe(201)
  return { invite: invite.json() as { id: string; token: string }, res: await call(joiner, 'POST', '/groups/join', { token: invite.json().token }) }
}

async function addMember(owner: TestUser, groupId: string, user: TestUser) {
  const { res } = await joinViaInvite(owner, groupId, user)
  expect(res.statusCode, res.body).toBe(200)
}

describe('creating and reading groups', () => {
  it('creates a group on the creators campus with them as OWNER', async () => {
    const owner = await makeUser(t)
    const g = await createGroup(owner, { description: 'late night dares', privacy: 'PRIVATE' })
    expect(g).toMatchObject({ myRole: 'OWNER', memberCount: 1, campus: { slug: 'uconn' }, allowCrossCampus: false })
    const mine = await call(owner, 'GET', '/groups')
    expect(mine.json().items.map((i: { id: string }) => i.id)).toContain(g.id)
  })

  it('requires campus verification and age confirmation', async () => {
    const unverified = await makeUser(t, { campus: null })
    const res = await call(unverified, 'POST', '/groups', { name: 'Nope Group' })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe('CAMPUS_VERIFICATION_REQUIRED')
    const minor = await makeUser(t, { adult: false })
    expect((await call(minor, 'POST', '/groups', { name: 'Nope Group' })).json().error.code).toBe('AGE_CONFIRMATION_REQUIRED')
    expect((await call(null, 'POST', '/groups', { name: 'Nope Group' })).statusCode).toBe(401)
  })

  it('validates input', async () => {
    const owner = await makeUser(t)
    for (const bad of [{ name: 'x' }, { name: 'y'.repeat(61) }, { name: 'ok name', privacy: 'SECRET' }, { name: 'ok name', campusId: 'c1', extra: 1 }]) {
      const res = await call(owner, 'POST', '/groups', bad)
      if ('campusId' in bad) expect(res.statusCode).toBe(201) // unknown keys are ignored, never trusted
      else expect(res.statusCode, JSON.stringify(bad)).toBe(400)
    }
    const g = await createGroup(owner)
    expect((await t.db.group.findUniqueOrThrow({ where: { id: g.id } })).campusId).toBe((await t.db.user.findUniqueOrThrow({ where: { id: owner.id } })).campusId)
  })

  it('IDOR: non-members get 404 for private groups on every read/write route', async () => {
    const [owner, outsider] = [await makeUser(t), await makeUser(t)]
    const g = await createGroup(owner)
    const routes = [
      ['GET', `/groups/${g.id}`],
      ['PATCH', `/groups/${g.id}`, { name: 'Hijacked' }],
      ['DELETE', `/groups/${g.id}`],
      ['POST', `/groups/${g.id}/leave`],
      ['GET', `/groups/${g.id}/members`],
      ['PATCH', `/groups/${g.id}/members/${owner.id}`, { role: 'MEMBER' }],
      ['DELETE', `/groups/${g.id}/members/${owner.id}`],
      ['POST', `/groups/${g.id}/invites`, {}],
      ['GET', `/groups/${g.id}/invites`],
      ['DELETE', `/groups/${g.id}/invites/whatever`],
      ['POST', `/groups/${g.id}/join`],
    ] as const
    for (const [method, url, body] of routes) {
      const res = await call(outsider, method, url, body)
      expect(res.statusCode, `${method} ${url}`).toBe(404)
    }
    const missing = await call(outsider, 'GET', '/groups/nonexistent-id')
    expect(missing.json()).toEqual({ error: { ...res404(missing).error } })
    const row = await t.db.group.findUniqueOrThrow({ where: { id: g.id } })
    expect(row.name).toBe((await call(owner, 'GET', `/groups/${g.id}`)).json().name)
    expect(await t.db.groupMember.count({ where: { groupId: g.id } })).toBe(1)
  })

  it('public groups are readable and joinable by users of the same campus only (unless cross-campus)', async () => {
    const owner = await makeUser(t)
    const sameCampus = await makeUser(t)
    const otherCampus = await makeUser(t, { campus: 'mcgill' })
    const unverified = await makeUser(t, { campus: null })
    const pub = await createGroup(owner, { privacy: 'PUBLIC' })

    expect((await call(sameCampus, 'GET', `/groups/${pub.id}`)).json()).toMatchObject({ myRole: null })
    expect((await call(otherCampus, 'GET', `/groups/${pub.id}`)).statusCode).toBe(404)
    expect((await call(unverified, 'GET', `/groups/${pub.id}`)).statusCode).toBe(404)
    expect((await call(sameCampus, 'POST', `/groups/${pub.id}/join`)).json()).toMatchObject({ myRole: 'MEMBER', memberCount: 2 })
    expect((await call(otherCampus, 'POST', `/groups/${pub.id}/join`)).statusCode).toBe(404)

    const open = await createGroup(owner, { privacy: 'PUBLIC', allowCrossCampus: true })
    expect((await call(otherCampus, 'POST', `/groups/${open.id}/join`)).json()).toMatchObject({ myRole: 'MEMBER' })
    expect((await call(unverified, 'POST', `/groups/${open.id}/join`)).statusCode).toBe(404)
  })
})

describe('campus rules for invites', () => {
  it('rejects a member from another campus unless the group allows cross-campus', async () => {
    const [owner, mcgill, uconn2] = [await makeUser(t), await makeUser(t, { campus: 'mcgill' }), await makeUser(t)]
    const closed = await createGroup(owner)
    const denied = await joinViaInvite(owner, closed.id, mcgill)
    expect(denied.res.statusCode).toBe(403)
    expect(denied.res.json().error.code).toBe('CAMPUS_MISMATCH')
    expect((await joinViaInvite(owner, closed.id, uconn2)).res.statusCode).toBe(200)

    const open = await createGroup(owner, { allowCrossCampus: true })
    expect((await joinViaInvite(owner, open.id, mcgill)).res.json()).toMatchObject({ myRole: 'MEMBER', campus: { slug: 'uconn' } })
  })

  it('rejects users without campus verification even with a valid token', async () => {
    const [owner, unverified] = [await makeUser(t), await makeUser(t, { campus: null })]
    const g = await createGroup(owner, { allowCrossCampus: true })
    const { res } = await joinViaInvite(owner, g.id, unverified)
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe('CAMPUS_VERIFICATION_REQUIRED')
  })
})

describe('invite links', () => {
  it('stores only a hash, shows the token once, and lists invites without tokens', async () => {
    const owner = await makeUser(t)
    const g = await createGroup(owner)
    const created = (await call(owner, 'POST', `/groups/${g.id}/invites`, { expiresInHours: 24, maxUses: 3 })).json()
    expect(created.token).toHaveLength(43)
    const row = await t.db.groupInvite.findUniqueOrThrow({ where: { id: created.id } })
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/)
    expect(row.tokenHash).not.toContain(created.token)
    const list = await call(owner, 'GET', `/groups/${g.id}/invites`)
    expect(list.json().items).toHaveLength(1)
    expect(list.body).not.toContain(created.token)
  })

  it('honours max uses, expiry and revocation, and does not consume a use for existing members', async () => {
    const [owner, a, b, c] = [await makeUser(t), await makeUser(t), await makeUser(t), await makeUser(t)]
    const g = await createGroup(owner)

    const single = await joinViaInvite(owner, g.id, a, { maxUses: 1 })
    expect(single.res.statusCode).toBe(200)
    expect((await call(a, 'POST', '/groups/join', { token: single.invite.token })).statusCode).toBe(200) // already a member: idempotent
    expect((await call(b, 'POST', '/groups/join', { token: single.invite.token })).statusCode).toBe(404) // exhausted
    expect((await t.db.groupInvite.findUniqueOrThrow({ where: { id: single.invite.id } })).uses).toBe(1)

    const expiring = (await call(owner, 'POST', `/groups/${g.id}/invites`, {})).json()
    await t.db.groupInvite.update({ where: { id: expiring.id }, data: { expiresAt: new Date(Date.now() - 1000) } })
    expect((await call(b, 'POST', '/groups/join', { token: expiring.token })).statusCode).toBe(404)

    const revocable = (await call(owner, 'POST', `/groups/${g.id}/invites`, {})).json()
    expect((await call(owner, 'DELETE', `/groups/${g.id}/invites/${revocable.id}`)).statusCode).toBe(204)
    expect((await call(c, 'POST', '/groups/join', { token: revocable.token })).statusCode).toBe(404)
    expect((await call(c, 'POST', '/groups/join', { token: 'x'.repeat(43) })).statusCode).toBe(404)
  })

  it('never lets more joiners through than max uses, even concurrently', async () => {
    const owner = await makeUser(t)
    const joiners = await Promise.all(Array.from({ length: 6 }, () => makeUser(t)))
    const g = await createGroup(owner)
    const invite = (await call(owner, 'POST', `/groups/${g.id}/invites`, { maxUses: 2 })).json()
    const results = await Promise.all(joiners.map((j) => call(j, 'POST', '/groups/join', { token: invite.token })))
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(2)
    expect(await t.db.groupMember.count({ where: { groupId: g.id } })).toBe(3)
  })

  it('only admins and the owner manage invites; invite ids are scoped to their group', async () => {
    const [owner, admin, member] = [await makeUser(t), await makeUser(t), await makeUser(t)]
    const [g, other] = [await createGroup(owner), await createGroup(owner)]
    await addMember(owner, g.id, admin)
    await addMember(owner, g.id, member)
    await call(owner, 'PATCH', `/groups/${g.id}/members/${admin.id}`, { role: 'ADMIN' })

    expect((await call(member, 'POST', `/groups/${g.id}/invites`, {})).statusCode).toBe(403)
    expect((await call(member, 'GET', `/groups/${g.id}/invites`)).statusCode).toBe(403)
    expect((await call(admin, 'POST', `/groups/${g.id}/invites`, {})).statusCode).toBe(201)

    const foreignInvite = (await call(owner, 'POST', `/groups/${other.id}/invites`, {})).json()
    // admin of `g` cannot revoke an invite of `other` by pairing ids
    expect((await call(admin, 'DELETE', `/groups/${g.id}/invites/${foreignInvite.id}`)).statusCode).toBe(404)
    expect((await t.db.groupInvite.findUniqueOrThrow({ where: { id: foreignInvite.id } })).revokedAt).toBeNull()
    expect((await call(admin, 'DELETE', `/groups/${other.id}/invites/${foreignInvite.id}`)).statusCode).toBe(404) // not a member of `other`
  })

  it('validates invite parameters', async () => {
    const owner = await makeUser(t)
    const g = await createGroup(owner)
    for (const bad of [{ expiresInHours: 0 }, { expiresInHours: 24 * 31 }, { maxUses: 0 }, { maxUses: 1000 }]) {
      expect((await call(owner, 'POST', `/groups/${g.id}/invites`, bad)).statusCode, JSON.stringify(bad)).toBe(400)
    }
    expect((await call(owner, 'POST', '/groups/join', { token: 'short' })).statusCode).toBe(400)
  })
})

describe('roles and membership', () => {
  async function setup() {
    const [owner, admin, member, other] = [await makeUser(t), await makeUser(t), await makeUser(t), await makeUser(t)]
    const g = await createGroup(owner)
    for (const u of [admin, member, other]) await addMember(owner, g.id, u)
    expect((await call(owner, 'PATCH', `/groups/${g.id}/members/${admin.id}`, { role: 'ADMIN' })).statusCode).toBe(204)
    return { owner, admin, member, other, g }
  }

  it('lists members with roles, paginated, hiding users blocked in either direction', async () => {
    const { owner, admin, member, g } = await setup()
    const all = await call(member, 'GET', `/groups/${g.id}/members`)
    expect(all.json().items).toHaveLength(4)
    expect(all.json().items[0]).toMatchObject({ role: 'OWNER', user: { id: owner.id } })
    expect(all.body).not.toContain('email')
    const page = await call(member, 'GET', `/groups/${g.id}/members?limit=3`)
    expect(page.json().items).toHaveLength(3)
    expect(page.json().nextCursor).toBeTruthy()

    await t.db.block.create({ data: { blockerId: admin.id, blockedId: member.id } })
    const hiddenFromMember = (await call(member, 'GET', `/groups/${g.id}/members`)).json().items.map((i: { user: { id: string } }) => i.user.id)
    expect(hiddenFromMember).not.toContain(admin.id)
    const hiddenFromAdmin = (await call(admin, 'GET', `/groups/${g.id}/members`)).json().items.map((i: { user: { id: string } }) => i.user.id)
    expect(hiddenFromAdmin).not.toContain(member.id)
  })

  it('only the owner changes roles; nobody changes their own', async () => {
    const { owner, admin, member, g } = await setup()
    expect((await call(admin, 'PATCH', `/groups/${g.id}/members/${member.id}`, { role: 'ADMIN' })).statusCode).toBe(403)
    expect((await call(member, 'PATCH', `/groups/${g.id}/members/${member.id}`, { role: 'ADMIN' })).statusCode).toBe(403)
    expect((await call(owner, 'PATCH', `/groups/${g.id}/members/${owner.id}`, { role: 'MEMBER' })).statusCode).toBe(403)
    expect((await call(owner, 'PATCH', `/groups/${g.id}/members/${member.id}`, { role: 'GOD' })).statusCode).toBe(400)
    expect((await call(owner, 'PATCH', `/groups/${g.id}/members/${member.id}`, { role: 'ADMIN' })).statusCode).toBe(204)
    expect((await call(owner, 'PATCH', `/groups/${g.id}/members/${member.id}`, { role: 'MEMBER' })).statusCode).toBe(204)
    const stranger = await makeUser(t)
    expect((await call(owner, 'PATCH', `/groups/${g.id}/members/${stranger.id}`, { role: 'ADMIN' })).statusCode).toBe(404)
  })

  it('transfers ownership: new owner, previous owner becomes admin, exactly one owner remains', async () => {
    const { owner, member, g } = await setup()
    expect((await call(owner, 'PATCH', `/groups/${g.id}/members/${member.id}`, { role: 'OWNER' })).statusCode).toBe(204)
    expect(await t.db.groupMember.count({ where: { groupId: g.id, role: 'OWNER' } })).toBe(1)
    expect((await t.db.groupMember.findFirstOrThrow({ where: { groupId: g.id, userId: owner.id } })).role).toBe('ADMIN')
    expect((await call(owner, 'DELETE', `/groups/${g.id}`)).statusCode).toBe(403)
    expect((await call(member, 'DELETE', `/groups/${g.id}`)).statusCode).toBe(204)
  })

  it('removal rules: owner removes anyone, admin only members, members nobody', async () => {
    const { owner, admin, member, other, g } = await setup()
    expect((await call(member, 'DELETE', `/groups/${g.id}/members/${other.id}`)).statusCode).toBe(403)
    expect((await call(admin, 'DELETE', `/groups/${g.id}/members/${owner.id}`)).statusCode).toBe(403)
    expect((await call(admin, 'DELETE', `/groups/${g.id}/members/${member.id}`)).statusCode).toBe(204)
    expect((await call(admin, 'DELETE', `/groups/${g.id}/members/${member.id}`)).statusCode).toBe(404)
    expect((await call(owner, 'DELETE', `/groups/${g.id}/members/${owner.id}`)).statusCode).toBe(403) // use leave
    expect((await call(owner, 'DELETE', `/groups/${g.id}/members/${admin.id}`)).statusCode).toBe(204)
    expect((await call(member, 'GET', `/groups/${g.id}`)).statusCode).toBe(404) // removed: loses access
  })

  it('leave: members may leave, the owner must transfer first (or delete when alone)', async () => {
    const { owner, member, g } = await setup()
    expect((await call(member, 'POST', `/groups/${g.id}/leave`)).statusCode).toBe(204)
    expect((await call(member, 'POST', `/groups/${g.id}/leave`)).statusCode).toBe(404)
    const blocked = await call(owner, 'POST', `/groups/${g.id}/leave`)
    expect(blocked.statusCode).toBe(409)
    expect(blocked.json().error.code).toBe('OWNER_MUST_TRANSFER')

    const solo = await createGroup(owner)
    expect((await call(owner, 'POST', `/groups/${solo.id}/leave`)).statusCode).toBe(204)
    expect(await t.db.group.count({ where: { id: solo.id } })).toBe(0)
  })

  it('update: admins edit name/description; privacy and campus flags are owner-only', async () => {
    const { owner, admin, member, g } = await setup()
    expect((await call(member, 'PATCH', `/groups/${g.id}`, { name: 'Nope' })).statusCode).toBe(403)
    expect((await call(admin, 'PATCH', `/groups/${g.id}`, { name: 'Renamed Crew', description: null })).json().name).toBe('Renamed Crew')
    expect((await call(admin, 'PATCH', `/groups/${g.id}`, { privacy: 'PUBLIC' })).statusCode).toBe(403)
    expect((await call(admin, 'PATCH', `/groups/${g.id}`, { allowCrossCampus: true })).statusCode).toBe(403)
    expect((await call(owner, 'PATCH', `/groups/${g.id}`, { privacy: 'PUBLIC', allowCrossCampus: true })).json()).toMatchObject({ privacy: 'PUBLIC', allowCrossCampus: true })
    for (const bad of [{ campusId: 'x' }, { slug: 'y' }, { avatarUrl: 'https://evil.example/a.png' }, { name: '' }]) {
      expect((await call(owner, 'PATCH', `/groups/${g.id}`, bad)).statusCode, JSON.stringify(bad)).toBe(400)
    }
  })

  it('delete: owner only, and cascades members and invites', async () => {
    const { owner, admin, g } = await setup()
    await call(owner, 'POST', `/groups/${g.id}/invites`, {})
    expect((await call(admin, 'DELETE', `/groups/${g.id}`)).statusCode).toBe(403)
    expect((await call(owner, 'DELETE', `/groups/${g.id}`)).statusCode).toBe(204)
    expect(await t.db.groupMember.count({ where: { groupId: g.id } })).toBe(0)
    expect(await t.db.groupInvite.count({ where: { groupId: g.id } })).toBe(0)
    expect((await call(owner, 'GET', `/groups/${g.id}`)).statusCode).toBe(404)
  })

  it('account deletion hands groups to the next member and removes groups left empty', async () => {
    const { owner, admin, g } = await setup()
    const solo = await createGroup(owner)
    await call(owner, 'POST', '/users/me/delete-code')
    const code = t.mail.codeFor(owner.email)
    const res = await call(owner, 'DELETE', '/users/me', { code, password: owner.password })
    expect(res.statusCode, res.body).toBe(204)
    expect((await t.db.groupMember.findFirstOrThrow({ where: { groupId: g.id, userId: admin.id } })).role).toBe('OWNER')
    expect(await t.db.groupMember.count({ where: { groupId: g.id, userId: owner.id } })).toBe(0)
    expect(await t.db.group.count({ where: { id: solo.id } })).toBe(0)
  })
})

function res404(res: { json(): { error: { code: string; message: string; requestId: string } } }) {
  return { error: res.json().error }
}
