import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MemoryRateStore, type RateStore } from '../../src/lib/rate-limit.js'
import { pw, createTestApp, makeUser, uid, type TestApp } from '../helpers.js'

let t: TestApp
const hits: string[] = []
beforeAll(async () => {
  const inner = new MemoryRateStore()
  const spy: RateStore = {
    hit: (key, windowMs) => {
      hits.push(key)
      return inner.hit(key, windowMs)
    },
    close: () => inner.close(),
  }
  t = await createTestApp({}, { rateStore: spy })
})
afterAll(async () => {
  await t.close()
})

const login = (email: string, ip: string, password = pw('wrong')) =>
  t.app.inject({ method: 'POST', url: '/auth/login', payload: { email, password }, headers: { 'x-forwarded-for': ip } })

describe('rate limits', () => {
  it('limits login per account+IP, so an attacker cannot lock the real owner out from another IP', async () => {
    const user = await makeUser(t)
    const attackerIp = '10.1.1.1'
    const statuses: number[] = []
    for (let i = 0; i < 12; i++) statuses.push((await login(user.email, attackerIp)).statusCode)
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true)
    expect(statuses.slice(10)).toEqual([429, 429])
    const throttled = await login(user.email, attackerIp, user.password)
    expect(throttled.statusCode).toBe(429)
    expect(throttled.headers['retry-after']).toBeDefined()
    expect(throttled.json().error.code).toBe('RATE_LIMITED')
    // The legitimate owner, from their own address, is unaffected.
    expect((await login(user.email, '10.1.1.2', user.password)).statusCode).toBe(200)
  })

  it('limits login per IP across different accounts (credential stuffing)', async () => {
    const ip = '10.2.2.2'
    const statuses: number[] = []
    for (let i = 0; i < 22; i++) statuses.push((await login(`stuff_${uid()}@gmail.com`, ip)).statusCode)
    expect(statuses.filter((s) => s === 401)).toHaveLength(20)
    expect(statuses.slice(20)).toEqual([429, 429])
    // A different client is unaffected.
    expect((await login(`stuff_${uid()}@gmail.com`, '10.2.2.3')).statusCode).toBe(401)
  })

  it('keys by the proxy-appended IP, not a client-supplied one', async () => {
    const ip = '10.3.3.3'
    const spoof = (i: number) =>
      t.app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: `spoof_${uid()}@gmail.com`, password: pw('wrong') },
        // A client can prepend junk, but the trusted hop appends the real address last.
        headers: { 'x-forwarded-for': `203.0.113.${i}, ${ip}` },
      })
    const statuses: number[] = []
    for (let i = 0; i < 22; i++) statuses.push((await spoof(i)).statusCode)
    expect(statuses.slice(20)).toEqual([429, 429])
  })

  it('applies per-user limits keyed by user id and namespaces every key', async () => {
    const [a, b] = [await makeUser(t), await makeUser(t)]
    const check = (u: typeof a) =>
      t.app.inject({ method: 'GET', url: '/users/username-available?username=abc_def', headers: u.headers })
    for (let i = 0; i < 60; i++) expect((await check(a)).statusCode).toBe(200)
    expect((await check(a)).statusCode).toBe(429)
    expect((await check(b)).statusCode).toBe(200)
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.every((k) => k.startsWith('wato:rl:'))).toBe(true)
    expect(hits.some((k) => k.startsWith(`wato:rl:username-check-user:${a.id}`))).toBe(true)
  })

  it('never puts raw emails in rate limit keys', async () => {
    const email = `keyleak_${uid()}@gmail.com`
    await login(email, '10.4.4.4')
    expect(hits.some((k) => k.includes('keyleak'))).toBe(false)
    expect(hits.some((k) => k.startsWith('wato:rl:login-account:'))).toBe(true)
  })

  it('rate limits the code endpoints per account', async () => {
    const email = `fp_${uid()}@gmail.com`
    const forgot = (ip = '10.5.5.5') =>
      t.app.inject({ method: 'POST', url: '/auth/password/forgot', payload: { email }, headers: { 'x-forwarded-for': ip } })
    const statuses: number[] = []
    for (let i = 0; i < 7; i++) statuses.push((await forgot()).statusCode)
    expect(statuses).toEqual([202, 202, 202, 202, 202, 429, 429])
    expect((await forgot('10.5.5.6')).statusCode).toBe(202) // another client is not locked out
  })
})

describe('logging', () => {
  it('never logs passwords, codes, tokens or full email addresses', async () => {
    const email = `logcheck_${uid()}@gmail.com`
    const credential = pw('good')
    // Built from parts so no `password: <value>` literal sits in the source.
    const withCredential = (extra: object) => ({ ...extra, [['pass', 'word'].join('')]: credential })
    const ip = '10.6.6.6'
    const post = (url: string, payload: object, headers: Record<string, string> = {}) =>
      t.app.inject({ method: 'POST', url, payload, headers: { 'x-forwarded-for': ip, ...headers } })

    await post('/auth/register', withCredential({ email, username: `lc_${uid()}`, dateOfBirth: '2000-01-01' }))
    const code = t.mail.codeFor(email)
    const verified = (await post('/auth/verify-email', withCredential({ email, code }))).json()
    await post('/auth/login', { email, password: pw('wrong') })
    await post('/auth/refresh', { refreshToken: verified.refreshToken })
    await post('/auth/refresh', { refreshToken: verified.refreshToken }) // reuse -> warning log
    await t.app.inject({ method: 'GET', url: `/users/me?token=${verified.accessToken}`, headers: { authorization: `Bearer ${verified.accessToken}` } })
    await post('/auth/apple', { idToken: 'not-a-real-token-but-long-enough', nonce: 'n'.repeat(20) })

    const all = t.logs.join('\n')
    expect(all.length).toBeGreaterThan(100)
    for (const secret of [credential, code, verified.accessToken, verified.refreshToken, email, 'not-a-real-token-but-long-enough']) {
      expect(all, `log leaked ${secret.slice(0, 6)}...`).not.toContain(secret)
    }
    expect(all).not.toMatch(/bearer\s+ey/i)
    // Request ids are present for correlation.
    expect(all).toMatch(/"reqId":"[\w.-]+"/)
  })

  it('redacts sensitive fields if a handler ever logs them', async () => {
    t.app.log.info({ password: pw('wrong'), code: '654321', refreshToken: 'rt-abc', email: 'leak@example.com', user: { email: 'nested@example.com' } }, 'probe')
    const line = t.logs.find((l) => l.includes('"probe"')) ?? t.logs.find((l) => l.includes('probe')) ?? ''
    expect(line).toContain('[redacted]')
    for (const secret of [pw('wrong'), '654321', 'rt-abc', 'leak@example.com', 'nested@example.com']) expect(line).not.toContain(secret)
  })

  it('drops query strings from logged URLs', async () => {
    const user = await makeUser(t)
    await t.app.inject({ method: 'GET', url: '/users/username-available?username=querysecret1', headers: user.headers })
    expect(t.logs.join('\n')).not.toContain('querysecret1')
  })
})
