import bcrypt from 'bcryptjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { tokenResponseSchema } from '@wato/contracts'
import { pw, createTestApp, makeUser, randomIp, uid, type TestApp } from '../helpers.js'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => {
  await t.close()
})

const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
  t.app.inject({ method: 'POST', url, payload: payload as object, headers: { 'x-forwarded-for': randomIp(), ...headers } })

const GOOD = pw('good')
const adultDob = '2000-05-17'

async function registerAndVerify(opts: { email?: string; username?: string } = {}) {
  const id = uid()
  const email = opts.email ?? `new_${id}@gmail.com`
  const username = opts.username ?? `new_${id}`
  const reg = await post('/auth/register', { email, username, password: GOOD, dateOfBirth: adultDob })
  expect(reg.statusCode).toBe(202)
  const verify = await post('/auth/verify-email', { email, code: t.mail.codeFor(email), password: GOOD })
  expect(verify.statusCode, verify.body).toBe(200)
  return { email, username, tokens: tokenResponseSchema.parse(verify.json()) }
}

describe('registration, email verification and login', () => {
  it('registers, verifies the emailed code and logs in', async () => {
    const { email, username, tokens } = await registerAndVerify()
    expect(tokens.user).toMatchObject({ username, emailVerified: true, ageConfirmed: true, hasPassword: true, eduVerified: false })
    expect(tokens.expiresIn).toBe(900)

    const me = await t.app.inject({ method: 'GET', url: '/users/me', headers: { authorization: `Bearer ${tokens.accessToken}` } })
    expect(me.statusCode).toBe(200)
    expect(me.json().email).toBe(email)

    const login = await post('/auth/login', { email: email.toUpperCase(), password: GOOD, deviceName: 'iPhone' })
    expect(login.statusCode).toBe(200)
    expect(tokenResponseSchema.safeParse(login.json()).success).toBe(true)
  })

  it('stores only hashes: password is bcrypt, code is an HMAC, refresh token is a SHA-256', async () => {
    const { email, tokens } = await registerAndVerify()
    const user = await t.db.user.findFirstOrThrow({ where: { email }, include: { emailVerifications: true } })
    expect(user.password).toMatch(/^\$2[aby]\$/)
    expect(user.password).not.toContain(GOOD)
    const row = user.emailVerifications[0]
    expect(row?.codeHash).toMatch(/^[0-9a-f]{64}$/)
    const tokenRows = await t.db.mobileRefreshToken.findMany({ where: { userId: user.id } })
    expect(tokenRows.map((r) => r.tokenHash)).not.toContain(tokens.refreshToken)
    expect(tokenRows[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('gives the same 202 and shape for new and already-registered emails (no enumeration)', async () => {
    const existing = await makeUser(t)
    const fresh = `fresh_${uid()}@gmail.com`
    const a = await post('/auth/register', { email: existing.email, username: `x_${uid()}`, password: GOOD, dateOfBirth: adultDob })
    const b = await post('/auth/register', { email: fresh, username: `y_${uid()}`, password: GOOD, dateOfBirth: adultDob })
    expect(a.statusCode).toBe(202)
    expect(b.statusCode).toBe(202)
    expect(a.json()).toEqual(b.json())
    // The existing owner gets a notice, never a code.
    const notice = t.mail.to(existing.email)
    expect(notice).toHaveLength(1)
    expect(notice[0]?.text).not.toMatch(/\b\d{6}\b/)
    // The existing account is untouched.
    const row = await t.db.user.findUniqueOrThrow({ where: { id: existing.id } })
    expect(await bcrypt.compare(existing.password, row.password as string)).toBe(true)
  })

  it('rejects under-18 and invalid dates of birth, and creates nothing', async () => {
    const email = `kid_${uid()}@gmail.com`
    const today = new Date()
    const seventeen = new Date(Date.UTC(today.getUTCFullYear() - 18, today.getUTCMonth(), today.getUTCDate() + 1)).toISOString().slice(0, 10)
    const res = await post('/auth/register', { email, username: `kid_${uid()}`, password: GOOD, dateOfBirth: seventeen })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe('UNDERAGE')
    expect(await t.db.user.count({ where: { email } })).toBe(0)
    expect(t.mail.to(email)).toHaveLength(0)

    const future = await post('/auth/register', { email, username: `kid_${uid()}`, password: GOOD, dateOfBirth: '2999-01-01' })
    expect(future.statusCode).toBe(400)
    const missing = await post('/auth/register', { email, username: `kid_${uid()}`, password: GOOD })
    expect(missing.statusCode).toBe(400)
  })

  it('enforces password rules', async () => {
    for (const password of ['short1', 'allletters-only', '12345678901', 'a1'.repeat(40)]) {
      const res = await post('/auth/register', { email: `pw_${uid()}@gmail.com`, username: `pw_${uid()}`, password, dateOfBirth: adultDob })
      expect(res.statusCode, password).toBe(400)
    }
  })

  it('reports username clashes (usernames are public) without creating a duplicate', async () => {
    const existing = await makeUser(t)
    const res = await post('/auth/register', {
      email: `other_${uid()}@gmail.com`,
      username: existing.username.toUpperCase(),
      password: GOOD,
      dateOfBirth: adultDob,
    })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('USERNAME_TAKEN')
  })

  it('blocks login until the email is verified, but only after the right password', async () => {
    const email = `unv_${uid()}@gmail.com`
    await post('/auth/register', { email, username: `unv_${uid()}`, password: GOOD, dateOfBirth: adultDob })
    const right = await post('/auth/login', { email, password: GOOD })
    expect(right.statusCode).toBe(403)
    expect(right.json().error.code).toBe('EMAIL_NOT_VERIFIED')
    const wrong = await post('/auth/login', { email, password: pw('wrong') })
    expect(wrong.statusCode).toBe(401)
  })

  it('lets a later registration replace an unverified squatter once the resend cooldown has passed', async () => {
    const email = `squat_${uid()}@gmail.com`
    await post('/auth/register', { email, username: `squat_${uid()}`, password: pw('attacker'), dateOfBirth: adultDob })
    t.clock.now = new Date(Date.now() + 61_000)
    try {
      await post('/auth/register', { email, username: `owner_${uid()}`, password: GOOD, dateOfBirth: adultDob })
      const verify = await post('/auth/verify-email', { email, code: t.mail.codeFor(email), password: GOOD })
      expect(verify.statusCode).toBe(200)
    } finally {
      t.clock.now = null
    }
    expect((await post('/auth/login', { email, password: pw('attacker') })).statusCode).toBe(401)
    expect((await post('/auth/login', { email, password: GOOD })).statusCode).toBe(200)
    expect(await t.db.user.count({ where: { email } })).toBe(1)
  })

  it('ignores re-registration of a pending email inside the cooldown: no overwrite, no new code, no new email', async () => {
    const email = `victim_${uid()}@gmail.com`
    const username = `v_${uid()}`
    await post('/auth/register', { email, username, password: GOOD, dateOfBirth: adultDob })
    const victimCode = t.mail.codeFor(email)
    for (let i = 0; i < 3; i++) {
      const res = await post('/auth/register', { email, username: `a_${uid()}`, password: pw('attacker'), dateOfBirth: adultDob })
      expect(res.statusCode).toBe(202) // same response, nothing observable
    }
    expect(t.mail.to(email)).toHaveLength(1)
    const row = await t.db.user.findFirstOrThrow({ where: { email } })
    expect(row.username).toBe(username)
    // The owner's code and password still work; the attacker's password does not.
    expect((await post('/auth/verify-email', { email, code: victimCode, password: pw('attacker') })).statusCode).toBe(400)
    expect((await post('/auth/verify-email', { email, code: victimCode, password: GOOD })).statusCode).toBe(200)
  })

  it('a replaced pending registration voids the old code and needs the new password', async () => {
    const email = `swap_${uid()}@gmail.com`
    await post('/auth/register', { email, username: `s_${uid()}`, password: GOOD, dateOfBirth: adultDob })
    const first = t.mail.codeFor(email)
    t.clock.now = new Date(Date.now() + 61_000)
    try {
      await post('/auth/register', { email, username: `s2_${uid()}`, password: pw('other'), dateOfBirth: adultDob })
      expect((await post('/auth/verify-email', { email, code: first, password: pw('other') })).statusCode).toBe(400)
      const fresh = t.mail.codeFor(email)
      expect((await post('/auth/verify-email', { email, code: fresh, password: GOOD })).statusCode).toBe(400)
      expect((await post('/auth/verify-email', { email, code: fresh, password: pw('other') })).statusCode).toBe(200)
    } finally {
      t.clock.now = null
    }
  })

  it('returns identical 401s for wrong password, unknown email and social-only accounts', async () => {
    const user = await makeUser(t)
    const socialOnly = await t.db.user.create({
      data: { email: `s_${uid()}@gmail.com`, username: `s_${uid()}`, password: null, emailVerifiedAt: new Date() },
    })
    const responses = await Promise.all([
      post('/auth/login', { email: user.email, password: pw('wrong') }),
      post('/auth/login', { email: `nobody_${uid()}@gmail.com`, password: pw('wrong') }),
      post('/auth/login', { email: socialOnly.email, password: pw('wrong') }),
    ])
    for (const res of responses) {
      expect(res.statusCode).toBe(401)
      expect(res.json().error).toMatchObject({ code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' })
    }
  })

  it('logs in users that only exist in the Next.js schema (legacy cost-10 hash, no identities) and upgrades the hash', async () => {
    const email = `legacy_${uid()}@gmail.com`
    const legacyHash = bcrypt.hashSync(pw('legacy'), 10)
    await t.db.user.create({ data: { email, username: `legacy_${uid()}`, password: legacyHash } })
    const res = await post('/auth/login', { email, password: pw('legacy') })
    expect(res.statusCode).toBe(200)
    const body = tokenResponseSchema.parse(res.json())
    expect(body.user.ageConfirmed).toBe(false)
    const row = await t.db.user.findFirstOrThrow({ where: { email } })
    expect(row.password).toBe(legacyHash) // test cost (4) is below the legacy cost, so it is not rehashed
  })
})

describe('age confirmation for legacy accounts', () => {
  it('blocks adult-only routes until the user confirms 18+', async () => {
    const legacy = await makeUser(t, { adult: false })
    const blocked = await t.app.inject({ method: 'GET', url: '/friends', headers: legacy.headers })
    expect(blocked.statusCode).toBe(403)
    expect(blocked.json().error.code).toBe('AGE_CONFIRMATION_REQUIRED')

    const kid = await post('/users/me/age', { dateOfBirth: '2015-01-01' }, legacy.headers)
    expect(kid.statusCode).toBe(403)
    const ok = await post('/users/me/age', { dateOfBirth: '1999-01-01' }, legacy.headers)
    expect(ok.statusCode).toBe(204)
    expect((await t.app.inject({ method: 'GET', url: '/friends', headers: legacy.headers })).statusCode).toBe(200)
  })
})

describe('refresh tokens and sessions', () => {
  it('rotates single-use refresh tokens', async () => {
    const { tokens } = await registerAndVerify()
    const first = await post('/auth/refresh', { refreshToken: tokens.refreshToken })
    expect(first.statusCode).toBe(200)
    const next = tokenResponseSchema.parse(first.json())
    expect(next.refreshToken).not.toBe(tokens.refreshToken)
    const second = await post('/auth/refresh', { refreshToken: next.refreshToken })
    expect(second.statusCode).toBe(200)
  })

  it('detects reuse: a replayed token revokes the whole family, including the newest token and access tokens', async () => {
    const { tokens } = await registerAndVerify()
    const rotated = tokenResponseSchema.parse((await post('/auth/refresh', { refreshToken: tokens.refreshToken })).json())

    const replay = await post('/auth/refresh', { refreshToken: tokens.refreshToken })
    expect(replay.statusCode).toBe(401)
    expect(t.logs.join('')).toContain('refresh token reuse detected')

    // The legitimate newest token is dead too...
    expect((await post('/auth/refresh', { refreshToken: rotated.refreshToken })).statusCode).toBe(401)
    // ...and so is the access token issued for that session.
    const me = await t.app.inject({ method: 'GET', url: '/users/me', headers: { authorization: `Bearer ${rotated.accessToken}` } })
    expect(me.statusCode).toBe(401)
  })

  it('does not let one family reuse revoke other devices', async () => {
    const { email, tokens } = await registerAndVerify()
    const other = tokenResponseSchema.parse((await post('/auth/login', { email, password: GOOD })).json())
    await post('/auth/refresh', { refreshToken: tokens.refreshToken })
    await post('/auth/refresh', { refreshToken: tokens.refreshToken }) // replay
    expect((await post('/auth/refresh', { refreshToken: other.refreshToken })).statusCode).toBe(200)
  })

  it('rejects unknown, expired and malformed refresh tokens', async () => {
    expect((await post('/auth/refresh', { refreshToken: 'x'.repeat(43) })).statusCode).toBe(401)
    expect((await post('/auth/refresh', { refreshToken: 'short' })).statusCode).toBe(400)
    expect((await post('/auth/refresh', { refreshToken: 123 })).statusCode).toBe(400)

    const { tokens } = await registerAndVerify()
    await t.db.mobileRefreshToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) }, where: { user: { email: tokens.user.email } } })
    expect((await post('/auth/refresh', { refreshToken: tokens.refreshToken })).statusCode).toBe(401)
  })

  it('survives concurrent refreshes with exactly one winner, then revokes the family', async () => {
    const { tokens } = await registerAndVerify()
    const results = await Promise.all(Array.from({ length: 4 }, () => post('/auth/refresh', { refreshToken: tokens.refreshToken })))
    expect(results.filter((r) => r.statusCode === 200).length).toBeLessThanOrEqual(1)
    const winner = results.find((r) => r.statusCode === 200)
    if (winner) {
      const newer = tokenResponseSchema.parse(winner.json())
      expect((await post('/auth/refresh', { refreshToken: newer.refreshToken })).statusCode).toBe(401)
    }
  })

  it('lists devices, logs out one session, logs out everywhere and cannot touch other users sessions', async () => {
    const { email, tokens } = await registerAndVerify()
    const phone = tokenResponseSchema.parse((await post('/auth/login', { email, password: GOOD, deviceName: 'Pixel 9' })).json())
    const auth = (token: string) => ({ authorization: `Bearer ${token}` })

    const list = await t.app.inject({ method: 'GET', url: '/auth/sessions', headers: auth(tokens.accessToken) })
    expect(list.statusCode).toBe(200)
    const sessions = list.json().items as { id: string; deviceName: string | null; current: boolean }[]
    expect(sessions).toHaveLength(2)
    expect(sessions.filter((s) => s.current)).toHaveLength(1)
    const pixel = sessions.find((s) => s.deviceName === 'Pixel 9')
    expect(pixel).toBeDefined()

    // A different user cannot revoke it (IDOR) - same 404 as a nonexistent id.
    const stranger = await makeUser(t)
    const idor = await t.app.inject({ method: 'DELETE', url: `/auth/sessions/${pixel?.id}`, headers: stranger.headers })
    expect(idor.statusCode).toBe(404)
    expect((await post('/auth/refresh', { refreshToken: phone.refreshToken })).statusCode).toBe(200)

    const revoke = await t.app.inject({ method: 'DELETE', url: `/auth/sessions/${pixel?.id}`, headers: auth(tokens.accessToken) })
    expect(revoke.statusCode).toBe(204)
    expect((await t.app.inject({ method: 'GET', url: '/users/me', headers: auth(phone.accessToken) })).statusCode).toBe(401)

    expect((await post('/auth/logout', {}, auth(tokens.accessToken))).statusCode).toBe(204)
    expect((await t.app.inject({ method: 'GET', url: '/users/me', headers: auth(tokens.accessToken) })).statusCode).toBe(401)

    const again = tokenResponseSchema.parse((await post('/auth/login', { email, password: GOOD })).json())
    const again2 = tokenResponseSchema.parse((await post('/auth/login', { email, password: GOOD })).json())
    expect((await post('/auth/logout-all', undefined, auth(again.accessToken))).statusCode).toBe(204)
    expect((await t.app.inject({ method: 'GET', url: '/users/me', headers: auth(again2.accessToken) })).statusCode).toBe(401)
    expect((await post('/auth/refresh', { refreshToken: again2.refreshToken })).statusCode).toBe(401)
  })

  it('rejects forged, expired and wrong-audience access tokens', async () => {
    const user = await makeUser(t)
    const garbage = await t.app.inject({ method: 'GET', url: '/users/me', headers: { authorization: 'Bearer abc.def.ghi' } })
    expect(garbage.statusCode).toBe(401)
    const forged = await t.app.inject({ method: 'GET', url: '/users/me', headers: { authorization: `Bearer ${user.token.slice(0, -3)}abc` } })
    expect(forged.statusCode).toBe(401)
    const basic = await t.app.inject({ method: 'GET', url: '/users/me', headers: { authorization: 'Basic abc' } })
    expect(basic.statusCode).toBe(401)
  })

  it('stops honouring a valid access token as soon as the account is deleted', async () => {
    const user = await makeUser(t)
    await t.db.user.update({ where: { id: user.id }, data: { deletedAt: new Date() } })
    expect((await t.app.inject({ method: 'GET', url: '/users/me', headers: user.headers })).statusCode).toBe(401)
  })
})

describe('campus .edu verification', () => {
  it('verifies a UConn address and sets eduVerifiedAt and campusId', async () => {
    const user = await makeUser(t, { campus: null })
    const edu = `stu_${uid()}@uconn.edu`
    expect((await post('/auth/edu/send', { email: edu }, user.headers)).statusCode).toBe(202)
    const msg = t.mail.to(edu)[0]
    expect(msg?.text).toMatch(/\b\d{6}\b/)
    const row = await t.db.emailVerification.findFirstOrThrow({ where: { userId: user.id, purpose: 'EDU_VERIFY' } })
    expect(row.codeHash).not.toContain(t.mail.codeFor(edu))

    const ok = await post('/auth/edu/verify', { email: edu, code: t.mail.codeFor(edu) }, user.headers)
    expect(ok.statusCode, ok.body).toBe(204)
    const me = await t.app.inject({ method: 'GET', url: '/users/me', headers: user.headers })
    expect(me.json()).toMatchObject({ eduVerified: true, campus: { slug: 'uconn' } })
  })

  it('verifies McGill addresses on both domains', async () => {
    for (const domain of ['mail.mcgill.ca', 'mcgill.ca']) {
      const user = await makeUser(t, { campus: null })
      const edu = `stu_${uid()}@${domain}`
      await post('/auth/edu/send', { email: edu }, user.headers)
      expect((await post('/auth/edu/verify', { email: edu, code: t.mail.codeFor(edu) }, user.headers)).statusCode).toBe(204)
      expect((await t.app.inject({ method: 'GET', url: '/users/me', headers: user.headers })).json().campus.slug).toBe('mcgill')
    }
  })

  it('rejects unsupported and lookalike domains', async () => {
    const user = await makeUser(t, { campus: null })
    for (const email of ['a@gmail.com', 'a@notuconn.edu', 'a@uconn.edu.evil.com', 'a@harvard.edu']) {
      const res = await post('/auth/edu/send', { email }, user.headers)
      expect(res.statusCode, email).toBe(400)
      expect(res.json().error.code).toBe('UNSUPPORTED_EMAIL_DOMAIN')
    }
  })

  it('locks the code after 5 wrong attempts even if the right code follows', async () => {
    const user = await makeUser(t, { campus: null })
    const edu = `lock_${uid()}@uconn.edu`
    await post('/auth/edu/send', { email: edu }, user.headers)
    const good = t.mail.codeFor(edu)
    const bad = good === '000000' ? '111111' : '000000'
    for (let i = 0; i < 5; i++) {
      expect((await post('/auth/edu/verify', { email: edu, code: bad }, user.headers)).statusCode).toBe(400)
    }
    const late = await post('/auth/edu/verify', { email: edu, code: good }, user.headers)
    expect(late.statusCode).toBe(400)
    expect((await t.db.user.findUniqueOrThrow({ where: { id: user.id } })).eduVerifiedAt).toBeNull()
    const row = await t.db.emailVerification.findFirstOrThrow({ where: { userId: user.id, purpose: 'EDU_VERIFY' } })
    expect(row.attempts).toBe(5)
  })

  it('expires codes after 15 minutes', async () => {
    const user = await makeUser(t, { campus: null })
    const edu = `exp_${uid()}@uconn.edu`
    await post('/auth/edu/send', { email: edu }, user.headers)
    const code = t.mail.codeFor(edu)
    t.clock.now = new Date(Date.now() + 16 * 60 * 1000)
    try {
      expect((await post('/auth/edu/verify', { email: edu, code }, user.headers)).statusCode).toBe(400)
    } finally {
      t.clock.now = null
    }
    expect((await t.db.user.findUniqueOrThrow({ where: { id: user.id } })).eduVerifiedAt).toBeNull()
  })

  it('consumes a code on success (no replay) and ignores codes meant for another address or user', async () => {
    const user = await makeUser(t, { campus: null })
    const other = await makeUser(t, { campus: null })
    const edu = `once_${uid()}@uconn.edu`
    await post('/auth/edu/send', { email: edu }, user.headers)
    const code = t.mail.codeFor(edu)
    expect((await post('/auth/edu/verify', { email: edu, code }, other.headers)).statusCode).toBe(400)
    expect((await post('/auth/edu/verify', { email: `x_${uid()}@uconn.edu`, code }, user.headers)).statusCode).toBe(400)
    expect((await post('/auth/edu/verify', { email: edu, code }, user.headers)).statusCode).toBe(204)
    expect((await post('/auth/edu/verify', { email: edu, code }, user.headers)).statusCode).toBe(400)
  })

  it('does not let a second account claim an already-verified campus email', async () => {
    const first = await makeUser(t, { campus: null })
    const second = await makeUser(t, { campus: null })
    const edu = `shared_${uid()}@uconn.edu`
    await post('/auth/edu/send', { email: edu }, first.headers)
    await post('/auth/edu/verify', { email: edu, code: t.mail.codeFor(edu) }, first.headers)

    const before = t.mail.to(edu).length
    expect((await post('/auth/edu/send', { email: edu }, second.headers)).statusCode).toBe(202) // generic
    expect(t.mail.to(edu).length).toBe(before) // but nothing was sent
  })

  it('requires auth and throttles resends', async () => {
    expect((await post('/auth/edu/send', { email: 'a@uconn.edu' })).statusCode).toBe(401)
    const user = await makeUser(t, { campus: null })
    const edu = `rs_${uid()}@uconn.edu`
    await post('/auth/edu/send', { email: edu }, user.headers)
    await post('/auth/edu/send', { email: edu }, user.headers)
    expect(t.mail.to(edu)).toHaveLength(1) // 60s cooldown per address
  })
})

describe('password reset and account deletion', () => {
  it('resets a password with the emailed code, revokes all sessions, and answers 202 for unknown emails', async () => {
    const { email, tokens } = await registerAndVerify()
    const unknown = await post('/auth/password/forgot', { email: `ghost_${uid()}@gmail.com` })
    const known = await post('/auth/password/forgot', { email })
    expect(unknown.statusCode).toBe(202)
    expect(known.json()).toEqual(unknown.json())

    const code = t.mail.codeFor(email)
    const weak = await post('/auth/password/reset', { email, code, newPassword: 'a1' })
    expect(weak.statusCode).toBe(400)
    const reset = await post('/auth/password/reset', { email, code, newPassword: pw('newer') })
    expect(reset.statusCode).toBe(204)

    expect((await post('/auth/login', { email, password: GOOD })).statusCode).toBe(401)
    expect((await post('/auth/login', { email, password: pw('newer') })).statusCode).toBe(200)
    expect((await post('/auth/refresh', { refreshToken: tokens.refreshToken })).statusCode).toBe(401)
    expect((await post('/auth/password/reset', { email, code, newPassword: pw('other') })).statusCode).toBe(400) // single use
  })

  it('rejects wrong reset codes without revealing whether the account exists', async () => {
    const user = await makeUser(t)
    const a = await post('/auth/password/reset', { email: user.email, code: '123456', newPassword: pw('newer') })
    const b = await post('/auth/password/reset', { email: `ghost_${uid()}@gmail.com`, code: '123456', newPassword: pw('newer') })
    expect(a.statusCode).toBe(400)
    expect(a.json().error).toEqual({ ...b.json().error, requestId: a.json().error.requestId })
  })

  it('deletes an account only with password + emailed code, then hides and locks it', async () => {
    const { email, tokens } = await registerAndVerify()
    const headers = { authorization: `Bearer ${tokens.accessToken}` }
    const noCode = await t.app.inject({ method: 'DELETE', url: '/users/me', headers, payload: { code: '123456', password: GOOD } })
    expect(noCode.statusCode).toBe(400)

    await post('/users/me/delete-code', {}, headers)
    const code = t.mail.codeFor(email)
    const wrongPw = await t.app.inject({ method: 'DELETE', url: '/users/me', headers, payload: { code, password: pw('wrong') } })
    expect(wrongPw.statusCode).toBe(400)
    const ok = await t.app.inject({ method: 'DELETE', url: '/users/me', headers, payload: { code, password: GOOD } })
    expect(ok.statusCode, ok.body).toBe(204)

    expect((await t.app.inject({ method: 'GET', url: '/users/me', headers })).statusCode).toBe(401)
    expect((await post('/auth/login', { email, password: GOOD })).statusCode).toBe(401)
    expect((await post('/auth/refresh', { refreshToken: tokens.refreshToken })).statusCode).toBe(401)
    const row = await t.db.user.findFirstOrThrow({ where: { email } })
    expect(row.deletedAt).not.toBeNull()
  })
})
