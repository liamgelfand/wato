import { describe, expect, it, vi } from 'vitest'
import { AppError } from '../../src/lib/errors.js'
import { MemoryRateStore, RateLimiter, type RateStore } from '../../src/lib/rate-limit.js'
import { generateCode, hmacCode, maskEmail, safeEqual, subjectKey } from '../../src/lib/crypto.js'
import { AccessTokens } from '../../src/services/access-token.js'
import { ageOn, assertAdult } from '../../src/services/auth.js'
import { emailDomain, findCampusByEmail } from '../../src/services/campus.js'
import { ResendEmailSender } from '../../src/services/email.js'
import { Passwords } from '../../src/services/passwords.js'
import { slugify } from '../../src/services/groups.js'
import { pw, testEnv } from '../helpers.js'

describe('age gate', () => {
  const now = new Date('2026-12-13T12:00:00Z')

  it('computes whole years', () => {
    expect(ageOn('2008-12-13', now)).toBe(18)
    expect(ageOn('2008-12-14', now)).toBe(17)
    expect(ageOn('2000-01-01', now)).toBe(26)
  })

  it('accepts exactly 18 and rejects 17 years 364 days', () => {
    expect(() => assertAdult('2008-12-13', now)).not.toThrow()
    expect(() => assertAdult('2008-12-14', now)).toThrowError(expect.objectContaining({ code: 'UNDERAGE', statusCode: 403 }))
  })

  it('rejects impossible dates', () => {
    for (const dob of ['2027-01-01', '1800-01-01', '2000-02-31']) {
      expect(() => assertAdult(dob, now), dob).toThrowError(expect.objectContaining({ code: 'INVALID_DATE_OF_BIRTH' }))
    }
  })
})

describe('campus domain matching', () => {
  const db = {
    campus: {
      findMany: async () => [
        { id: 'c1', slug: 'uconn', emailDomains: ['uconn.edu'] },
        { id: 'c2', slug: 'mcgill', emailDomains: ['mail.mcgill.ca', 'mcgill.ca'] },
      ],
    },
  } as never

  it.each([
    ['a@uconn.edu', 'uconn'],
    ['a@engr.uconn.edu', 'uconn'],
    ['a@mail.mcgill.ca', 'mcgill'],
    ['a@mcgill.ca', 'mcgill'],
    ['A@UCONN.EDU', 'uconn'],
    ['a@notuconn.edu', null],
    ['a@uconn.edu.evil.com', null],
    ['a@gmail.com', null],
    ['no-at-sign', null],
  ])('%s -> %s', async (email, slug) => {
    expect((await findCampusByEmail(db, email))?.slug ?? null).toBe(slug)
  })

  it('extracts domains', () => {
    expect(emailDomain('x@Y.com')).toBe('y.com')
    expect(emailDomain('nope')).toBeNull()
  })
})

describe('rate limiter', () => {
  const rule = { name: 'unit', max: 2, windowSec: 60 }

  it('allows up to max then throws 429 with Retry-After', async () => {
    const limiter = new RateLimiter(new MemoryRateStore())
    await limiter.check(rule, 'a')
    await limiter.check(rule, 'a')
    const err = await limiter.check(rule, 'a').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AppError)
    expect((err as AppError).statusCode).toBe(429)
    expect(Number((err as AppError).headers?.['retry-after'])).toBeGreaterThan(0)
    await limiter.close()
  })

  it('isolates subjects and rule namespaces', async () => {
    const limiter = new RateLimiter(new MemoryRateStore())
    await limiter.check(rule, 'a')
    await limiter.check(rule, 'a')
    await expect(limiter.check(rule, 'b')).resolves.toBeUndefined()
    await expect(limiter.check({ ...rule, name: 'other' }, 'a')).resolves.toBeUndefined()
    await limiter.close()
  })

  it('namespaces keys', async () => {
    const hit = vi.fn(async () => ({ count: 1, ttlMs: 1000 }))
    const limiter = new RateLimiter({ hit } as RateStore)
    await limiter.check(rule, 'abc')
    expect(hit).toHaveBeenCalledWith('wato:rl:unit:abc', 60_000)
    await limiter.close()
  })

  it('falls back to in-memory counting when the shared store fails (still enforcing)', async () => {
    const onError = vi.fn()
    const limiter = new RateLimiter({ hit: async () => { throw new Error('redis down') } }, onError)
    await limiter.check(rule, 'a')
    await limiter.check(rule, 'a')
    await expect(limiter.check(rule, 'a')).rejects.toMatchObject({ statusCode: 429 })
    expect(onError).toHaveBeenCalled()
    await limiter.close()
  })

  it('resets after the window', async () => {
    vi.useFakeTimers()
    const store = new MemoryRateStore()
    expect((await store.hit('k', 1000)).count).toBe(1)
    expect((await store.hit('k', 1000)).count).toBe(2)
    vi.advanceTimersByTime(1001)
    expect((await store.hit('k', 1000)).count).toBe(1)
    await store.close()
    vi.useRealTimers()
  })
})

describe('crypto helpers', () => {
  it('generates six digit codes including leading zeros', () => {
    for (let i = 0; i < 200; i++) expect(generateCode()).toMatch(/^\d{6}$/)
  })

  it('binds code hashes to their scope and secret', () => {
    const a = hmacCode('s'.repeat(32), 'user1:EDU_VERIFY:a@uconn.edu', '123456')
    expect(a).not.toBe(hmacCode('s'.repeat(32), 'user2:EDU_VERIFY:a@uconn.edu', '123456'))
    expect(a).not.toBe(hmacCode('t'.repeat(32), 'user1:EDU_VERIFY:a@uconn.edu', '123456'))
    expect(a).not.toContain('123456')
  })

  it('compares in constant-time shape and masks emails', () => {
    expect(safeEqual('abc', 'abc')).toBe(true)
    expect(safeEqual('abc', 'abd')).toBe(false)
    expect(safeEqual('abc', 'abcd')).toBe(false)
    expect(maskEmail('alice@uconn.edu')).toBe('a***@uconn.edu')
    expect(subjectKey(' Alice@UConn.edu ')).toBe(subjectKey('alice@uconn.edu'))
    expect(subjectKey('alice@uconn.edu')).not.toContain('alice')
  })
})

describe('access tokens', () => {
  const env = testEnv()
  const tokens = new AccessTokens(env)

  it('round-trips and is short-lived (15 minutes)', async () => {
    const token = await tokens.sign({ userId: 'u1', sessionId: 's1' })
    expect(await tokens.verify(token)).toEqual({ userId: 'u1', sessionId: 's1' })
    const payload = JSON.parse(Buffer.from(token.split('.')[1] as string, 'base64url').toString())
    expect(payload.exp - payload.iat).toBe(900)
  })

  it('rejects tampering, other secrets, other audiences and garbage', async () => {
    const token = await tokens.sign({ userId: 'u1', sessionId: 's1' })
    expect(await tokens.verify(`${token}x`)).toBeNull()
    expect(await new AccessTokens(testEnv({ JWT_ACCESS_SECRET: 'z'.repeat(40) })).verify(token)).toBeNull()
    expect(await new AccessTokens(testEnv({ JWT_AUDIENCE: 'other' })).verify(token)).toBeNull()
    expect(await tokens.verify('not.a.jwt')).toBeNull()
    expect(await tokens.verify('')).toBeNull()
  })
})

describe('passwords', () => {
  it('verifies bcrypt hashes produced by the Next.js app (cost 10, $2a$)', async () => {
    const bcrypt = (await import('bcryptjs')).default
    const legacy = bcrypt.hashSync(pw('legacy'), 10)
    const passwords = new Passwords(4)
    expect(await passwords.verify(pw('legacy'), legacy)).toBe(true)
    expect(await passwords.verify('wrong', legacy)).toBe(false)
    expect(passwords.needsRehash(legacy)).toBe(false) // cost 10 >= 4
    expect(new Passwords(12).needsRehash(legacy)).toBe(true)
  })

  it('runs a comparison and returns false when there is no hash', async () => {
    expect(await new Passwords(4).verify('anything', null)).toBe(false)
  })
})

describe('Resend email sender', () => {
  it('posts to the Resend API with a bearer key and never calls the network in tests', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }))
    await new ResendEmailSender('re_test_key', 'Wato <no-reply@example.com>', fetchMock as never).send({
      to: 'a@uconn.edu',
      subject: 's',
      text: 'code 123456',
    })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.resend.com/emails')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer re_test_key')
    expect(JSON.parse(init.body as string)).toMatchObject({ to: ['a@uconn.edu'], from: 'Wato <no-reply@example.com>' })
  })

  it('throws on provider errors without leaking the key', async () => {
    const sender = new ResendEmailSender('re_secret', 'f@example.com', (async () => new Response('no', { status: 500 })) as never)
    await expect(sender.send({ to: 'a@b.co', subject: 's', text: 't' })).rejects.toThrow(/500/)
    await expect(sender.send({ to: 'a@b.co', subject: 's', text: 't' })).rejects.not.toThrow(/re_secret/)
  })
})

describe('slugify', () => {
  it('produces url-safe slugs', () => {
    expect(slugify('  Late-Night  Dares! 🎉 ')).toBe('late-night-dares')
    expect(slugify('🎉🎉')).toBe('group')
  })
})
