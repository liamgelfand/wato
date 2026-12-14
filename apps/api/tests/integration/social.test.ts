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

const NONCE = 'client-generated-nonce-0123456789'
const post = (url: string, payload: unknown) =>
  t.app.inject({ method: 'POST', url, payload: payload as object, headers: { 'x-forwarded-for': randomIp() } })

const appleToken = (claims: Record<string, unknown>, opts?: Parameters<typeof t.apple.sign>[1]) =>
  t.apple.sign({ nonce: NONCE, email_verified: 'true', ...claims }, opts)
const googleToken = (claims: Record<string, unknown>, opts?: Parameters<typeof t.google.sign>[1]) =>
  t.google.sign({ nonce: NONCE, email_verified: true, ...claims }, opts)

describe('Sign in with Apple', () => {
  it('creates an account (18+ attested, name from first sign-in) and signs in again without extra input', async () => {
    const sub = `apple-${uid()}`
    const email = `apple_${uid()}@gmail.com`
    const first = await post('/auth/apple', {
      idToken: await appleToken({ sub, email }),
      nonce: NONCE,
      dateOfBirth: '2001-02-03',
      fullName: { givenName: 'Alex', familyName: 'Doe' },
    })
    expect(first.statusCode, first.body).toBe(200)
    const body = tokenResponseSchema.parse(first.json())
    expect(body.user).toMatchObject({ email, displayName: 'Alex Doe', emailVerified: true, ageConfirmed: true, hasPassword: false })

    // Apple omits name/email on later sign-ins: we only need the stable subject.
    const again = await post('/auth/apple', { idToken: await appleToken({ sub }), nonce: NONCE })
    expect(again.statusCode, again.body).toBe(200)
    expect(again.json().user.id).toBe(body.user.id)
    expect(await t.db.authIdentity.count({ where: { provider: 'APPLE', providerSubject: sub } })).toBe(1)
  })

  it('requires a date of birth for new accounts and rejects under-18', async () => {
    const claims = { sub: `apple-${uid()}`, email: `new_${uid()}@gmail.com` }
    const noDob = await post('/auth/apple', { idToken: await appleToken(claims), nonce: NONCE })
    expect(noDob.statusCode).toBe(400)
    expect(noDob.json().error.code).toBe('AGE_REQUIRED')
    const year = new Date().getUTCFullYear() - 16
    const minor = await post('/auth/apple', { idToken: await appleToken(claims), nonce: NONCE, dateOfBirth: `${year}-01-01` })
    expect(minor.statusCode).toBe(403)
    expect(minor.json().error.code).toBe('UNDERAGE')
    expect(await t.db.user.count({ where: { email: claims.email } })).toBe(0)
  })

  it('handles private relay emails: account is created, never linked to anyone else', async () => {
    const relay = `${uid()}@privaterelay.appleid.com`
    const res = await post('/auth/apple', {
      idToken: await appleToken({ sub: `apple-${uid()}`, email: relay, is_private_email: 'true' }),
      nonce: NONCE,
      dateOfBirth: '2000-01-01',
    })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().user.email).toBe(relay)
    expect(res.json().user.username).not.toContain('privaterelay')
  })

  it('refuses to create or link an account without a verified email', async () => {
    const victim = await makeUser(t)
    const sub = `apple-${uid()}`
    const unverified = await post('/auth/apple', {
      idToken: await appleToken({ sub, email: victim.email, email_verified: 'false' }),
      nonce: NONCE,
      dateOfBirth: '2000-01-01',
    })
    expect(unverified.statusCode).toBe(400)
    const noEmail = await post('/auth/apple', { idToken: await appleToken({ sub: `apple-${uid()}` }), nonce: NONCE, dateOfBirth: '2000-01-01' })
    expect(noEmail.statusCode).toBe(400)
    expect(await t.db.authIdentity.count({ where: { providerSubject: sub } })).toBe(0)
  })

  it('links to an existing account only by verified email', async () => {
    const user = await makeUser(t)
    const sub = `apple-${uid()}`
    const res = await post('/auth/apple', { idToken: await appleToken({ sub, email: user.email.toUpperCase() }), nonce: NONCE })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().user.id).toBe(user.id)
    const identity = await t.db.authIdentity.findUniqueOrThrow({ where: { provider_providerSubject: { provider: 'APPLE', providerSubject: sub } } })
    expect(identity.userId).toBe(user.id)
    // The password of an already-verified account keeps working.
    const row = await t.db.user.findUniqueOrThrow({ where: { id: user.id } })
    expect(await bcrypt.compare(user.password, row.password as string)).toBe(true)
  })

  it('prevents pre-registration takeover: linking to an account whose email was never verified clears its password and sessions', async () => {
    const email = `pre_${uid()}@gmail.com`
    const attacker = await t.db.user.create({
      data: { email, username: `pre_${uid()}`, password: await bcrypt.hash(pw('attacker'), 4) },
    })
    await t.db.mobileRefreshToken.create({
      data: { userId: attacker.id, familyId: 'attacker-session', tokenHash: `h_${uid()}`, expiresAt: new Date(Date.now() + 1e9) },
    })
    const res = await post('/auth/google', { idToken: await googleToken({ sub: `g-${uid()}`, email }), nonce: NONCE })
    expect(res.statusCode, res.body).toBe(200)
    const row = await t.db.user.findUniqueOrThrow({ where: { id: attacker.id } })
    expect(row.password).toBeNull()
    expect(row.emailVerifiedAt).not.toBeNull()
    expect(await t.db.mobileRefreshToken.count({ where: { userId: attacker.id, familyId: 'attacker-session', revokedAt: null } })).toBe(0)
    expect((await post('/auth/login', { email, password: pw('attacker') })).statusCode).toBe(401)
  })

  it.each([
    ['bad audience', () => appleToken({ sub: 'a1', email: 'a@b.co' }, { audience: 'com.evil.app' })],
    ['bad issuer', () => appleToken({ sub: 'a1', email: 'a@b.co' }, { issuer: 'https://evil.example' })],
    ['expired', () => appleToken({ sub: 'a1', email: 'a@b.co' }, { expiresIn: Math.floor(Date.now() / 1000) - 600 })],
    ['unknown signing key', () => t.apple.signWithUnknownKey({ sub: 'a1', email: 'a@b.co', nonce: NONCE })],
    ['wrong nonce', () => appleToken({ sub: 'a1', email: 'a@b.co', nonce: 'another-nonce-0123456789' })],
  ])('rejects a token with %s (401, no account created)', async (_name, make) => {
    const res = await post('/auth/apple', { idToken: await make(), nonce: NONCE, dateOfBirth: '2000-01-01' })
    expect(res.statusCode).toBe(401)
    expect(res.json().error.code).toBe('INVALID_ID_TOKEN')
    expect(await t.db.user.count({ where: { email: 'a@b.co' } })).toBe(0)
  })

  it('does not accept a Google token on the Apple endpoint', async () => {
    const res = await post('/auth/apple', { idToken: await googleToken({ sub: 'g', email: 'g@gmail.com' }), nonce: NONCE, dateOfBirth: '2000-01-01' })
    expect(res.statusCode).toBe(401)
  })
})

describe('Sign in with Google', () => {
  it('creates an account, then logs in by subject even if the email later changes', async () => {
    const sub = `g-${uid()}`
    const email = `g_${uid()}@gmail.com`
    const created = await post('/auth/google', { idToken: await googleToken({ sub, email }), nonce: NONCE, dateOfBirth: '1998-07-07' })
    expect(created.statusCode, created.body).toBe(200)
    const again = await post('/auth/google', { idToken: await googleToken({ sub, email: `changed_${uid()}@gmail.com` }), nonce: NONCE })
    expect(again.statusCode).toBe(200)
    expect(again.json().user.id).toBe(created.json().user.id)
  })

  it('accepts the web client id as audience', async () => {
    const res = await post('/auth/google', {
      idToken: await googleToken({ sub: `g-${uid()}`, email: `w_${uid()}@gmail.com` }, { audience: 'google-web-client' }),
      nonce: NONCE,
      dateOfBirth: '1998-07-07',
    })
    expect(res.statusCode).toBe(200)
  })

  it('rejects unverified Google emails', async () => {
    const res = await post('/auth/google', {
      idToken: await googleToken({ sub: `g-${uid()}`, email: `u_${uid()}@gmail.com`, email_verified: false }),
      nonce: NONCE,
      dateOfBirth: '1998-07-07',
    })
    expect(res.statusCode).toBe(400)
  })

  it('marks the user campus-verified when Google vouches for a campus address', async () => {
    const res = await post('/auth/google', {
      idToken: await googleToken({ sub: `g-${uid()}`, email: `stu_${uid()}@mail.mcgill.ca` }),
      nonce: NONCE,
      dateOfBirth: '2003-03-03',
    })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().user).toMatchObject({ eduVerified: true, campus: { slug: 'mcgill' } })
  })

  it('refuses sign-in for deleted accounts', async () => {
    const sub = `g-${uid()}`
    const created = await post('/auth/google', { idToken: await googleToken({ sub, email: `d_${uid()}@gmail.com` }), nonce: NONCE, dateOfBirth: '1998-07-07' })
    await t.db.user.update({ where: { id: created.json().user.id }, data: { deletedAt: new Date() } })
    const res = await post('/auth/google', { idToken: await googleToken({ sub }), nonce: NONCE })
    expect(res.statusCode).toBe(401)
    expect(res.json().error.code).toBe('ACCOUNT_UNAVAILABLE')
  })

  it('validates the request body', async () => {
    expect((await post('/auth/google', { nonce: NONCE })).statusCode).toBe(400)
    expect((await post('/auth/google', { idToken: 'x'.repeat(30), nonce: 'short' })).statusCode).toBe(400)
  })
})
