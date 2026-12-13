import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { healthResponseSchema } from '@wato/contracts'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import { loadEnv } from '../src/config/env.js'

describe('GET /health', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildApp(loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' }))
  })

  afterAll(async () => {
    await app.close()
  })

  it('returns a response matching the contract', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' })
    expect(res.statusCode).toBe(200)
    expect(healthResponseSchema.safeParse(res.json()).success).toBe(true)
  })

  it('sets security headers', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' })
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['x-ratelimit-limit']).toBeDefined()
  })
})

describe('loadEnv', () => {
  it('applies defaults', () => {
    const env = loadEnv({})
    expect(env.PORT).toBe(4000)
    expect(env.CORS_ORIGINS).toEqual([])
  })

  it('rejects invalid values', () => {
    expect(() => loadEnv({ PORT: 'abc' })).toThrow(/Invalid environment/)
  })
})
