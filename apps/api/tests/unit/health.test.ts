import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { healthResponseSchema } from '@wato/contracts'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../../src/app.js'
import { loadEnv } from '../../src/config/env.js'
import { dbUrl, pw, testEnv } from '../helpers.js'

describe('GET /health', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildApp(testEnv())
  })

  afterAll(async () => {
    await app.close()
  })

  it('returns a response matching the contract', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' })
    expect(res.statusCode).toBe(200)
    expect(healthResponseSchema.safeParse(res.json()).success).toBe(true)
  })

  it('sets security headers and a request id', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' })
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['x-request-id']).toMatch(/^[\w.-]{8,64}$/)
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it('applies the global rate limit to API routes but not to health probes', async () => {
    expect((await app.inject({ method: 'GET', url: '/health' })).headers['x-ratelimit-limit']).toBeUndefined()
    expect((await app.inject({ method: 'GET', url: '/users/me' })).headers['x-ratelimit-limit']).toBeDefined()
  })

  it('echoes a well-formed incoming request id and replaces a malformed one', async () => {
    const ok = await app.inject({ method: 'GET', url: '/health', headers: { 'x-request-id': 'client-req-12345' } })
    expect(ok.headers['x-request-id']).toBe('client-req-12345')
    const bad = await app.inject({ method: 'GET', url: '/health', headers: { 'x-request-id': 'x\ninjected' } })
    expect(bad.headers['x-request-id']).not.toContain('injected')
  })

  it('returns the standard error format for unknown routes', async () => {
    const res = await app.inject({ method: 'GET', url: '/nope' })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toMatchObject({ error: { code: 'NOT_FOUND', requestId: expect.any(String) } })
  })

  it('rejects protected routes without a token', async () => {
    const res = await app.inject({ method: 'GET', url: '/users/me' })
    expect(res.statusCode).toBe(401)
    expect(res.json().error.code).toBe('UNAUTHORIZED')
  })

  it('returns 400 for malformed JSON and validation errors without echoing input', async () => {
    const malformed = await app.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: '{nope',
    })
    expect(malformed.statusCode).toBe(400)
    const invalid = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'not-an-email', password: pw('wrong') },
    })
    expect(invalid.statusCode).toBe(400)
    expect(invalid.json().error.code).toBe('VALIDATION_ERROR')
    expect(invalid.body).not.toContain(pw('wrong'))
  })
})

describe('loadEnv', () => {
  const base = {
    DATABASE_URL: dbUrl('u', pw('good'), 'localhost:5432', 'db'),
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    CODE_HASH_SECRET: 'b'.repeat(32),
  }

  it('applies defaults', () => {
    const env = loadEnv(base)
    expect(env.PORT).toBe(4000)
    expect(env.CORS_ORIGINS).toEqual([])
    expect(env.ACCESS_TOKEN_TTL_SEC).toBe(900)
    expect(env.APPLE_CLIENT_IDS).toEqual([])
  })

  it('rejects invalid values', () => {
    expect(() => loadEnv({ ...base, PORT: 'abc' })).toThrow(/Invalid environment/)
  })

  it('has no fallback for secrets or the database', () => {
    expect(() => loadEnv({})).toThrow(/JWT_ACCESS_SECRET/)
    expect(() => loadEnv({ ...base, JWT_ACCESS_SECRET: 'short' })).toThrow(/at least 32/)
    expect(() => loadEnv({ ...base, DATABASE_URL: '' })).toThrow(/DATABASE_URL/)
  })

  it('requires distinct secrets', () => {
    expect(() => loadEnv({ ...base, CODE_HASH_SECRET: base.JWT_ACCESS_SECRET })).toThrow(/must differ/i)
  })

  it('refuses placeholders and console email in production', () => {
    const media = Object.fromEntries(
      ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_STREAM_API_TOKEN', 'STREAM_CUSTOMER_CODE', 'STREAM_SIGNING_KEY_ID', 'STREAM_SIGNING_KEY_JWK', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'].map((k) => [k, 'fake-value']),
    )
    const prod = {
      ...base,
      ...media,
      NODE_ENV: 'production',
      APPLE_CLIENT_IDS: 'com.wato.ios',
      EMAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 'k',
      EMAIL_FROM: 'Wato <no-reply@example.com>',
      MEDIA_PROVIDER: 'cloudflare',
      STREAM_WEBHOOK_SECRET: 'w'.repeat(24),
    }
    expect(() => loadEnv(prod)).not.toThrow()
    expect(() => loadEnv({ ...prod, MEDIA_PROVIDER: 'fake' })).toThrow(/fake media/)
    expect(() => loadEnv({ ...prod, R2_BUCKET: undefined })).toThrow(/R2_BUCKET/)
    expect(() => loadEnv({ ...prod, JWT_ACCESS_SECRET: 'change-me-'.padEnd(40, 'x') })).toThrow(/placeholder/i)
    expect(() => loadEnv({ ...prod, EMAIL_PROVIDER: 'console' })).toThrow(/console email/)
  })

  it('requires Resend settings when selected', () => {
    expect(() => loadEnv({ ...base, EMAIL_PROVIDER: 'resend' })).toThrow(/RESEND_API_KEY/)
  })

  it('parses comma separated client ids', () => {
    expect(loadEnv({ ...base, GOOGLE_CLIENT_IDS: ' a , b ,' }).GOOGLE_CLIENT_IDS).toEqual(['a', 'b'])
  })
})
