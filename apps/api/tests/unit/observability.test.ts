import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../../src/app.js'
import { loadEnv } from '../../src/config/env.js'
import { createSentryReporter, parseDsn } from '../../src/lib/error-reporter.js'
import { Metrics } from '../../src/lib/metrics.js'
import { dbUrl, pw, testEnv } from '../helpers.js'

describe('parseDsn', () => {
  it('builds the envelope endpoint', () => {
    expect(parseDsn('https://abc123@o1.ingest.example.io/42')).toEqual({
      endpoint: 'https://o1.ingest.example.io/api/42/envelope/',
      key: 'abc123',
    })
    expect(parseDsn('https://k@host.example/sentry/7').endpoint).toBe('https://host.example/sentry/api/7/envelope/')
  })

  it('rejects a DSN without a key or project', () => {
    expect(() => parseDsn('https://host.example/42')).toThrow(/SENTRY_DSN/)
    expect(() => parseDsn('https://k@host.example')).toThrow(/SENTRY_DSN/)
  })
})

describe('createSentryReporter', () => {
  it('posts an envelope with the error and request id only', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(null, { status: 200 })
    }) as unknown as typeof fetch
    const reporter = createSentryReporter({ dsn: 'https://key@sentry.example/9', environment: 'test', release: 'r1', fetch: fakeFetch })
    reporter.capture(new TypeError('boom'), { requestId: 'req-12345678', route: '/x', method: 'GET' })
    await reporter.flush()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://sentry.example/api/9/envelope/')
    expect((calls[0]!.init.headers as Record<string, string>)['x-sentry-auth']).toContain('sentry_key=key')
    const event = JSON.parse(String(calls[0]!.init.body).split('\n')[2]!)
    expect(event).toMatchObject({ environment: 'test', release: 'r1', extra: { requestId: 'req-12345678' }, tags: { route: '/x' } })
    expect(event.exception.values[0]).toMatchObject({ type: 'TypeError', value: 'boom' })
  })

  it('never throws when delivery fails', async () => {
    const failing = (async () => {
      throw new Error('network')
    }) as unknown as typeof fetch
    const reporter = createSentryReporter({ dsn: 'https://key@sentry.example/9', environment: 'test', fetch: failing })
    reporter.capture(new Error('x'))
    await expect(reporter.flush()).resolves.toBeUndefined()
  })
})

describe('Metrics', () => {
  it('renders counters, histograms and gauges in Prometheus text', () => {
    const m = new Metrics()
    m.inc('reqs_total', { route: '/a"b' })
    m.inc('reqs_total', { route: '/a"b' }, 2)
    m.observe('lat_seconds', 0.03, { route: '/a' })
    m.gauge('conns', 'Open', () => 4)
    const text = m.render()
    expect(text).toContain('reqs_total{route="/a\\"b"} 3')
    expect(text).toContain('lat_seconds_bucket{route="/a",le="0.05"} 1')
    expect(text).toContain('lat_seconds_bucket{route="/a",le="0.01"} 0')
    expect(text).toContain('lat_seconds_bucket{route="/a",le="+Inf"} 1')
    expect(text).toContain('conns 4')
  })
})

describe('health, readiness and metrics routes', () => {
  const metricsToken = 'metrics-token-'.padEnd(32, 'x')
  let app: FastifyInstance
  const captured: unknown[] = []

  beforeAll(async () => {
    const reporter = { enabled: true, capture: (e: unknown) => void captured.push(e), flush: async () => undefined }
    // No database is reachable in unit tests: /ready must report it, and DB-backed routes fail with 5xx.
    app = await buildApp(testEnv({ METRICS_TOKEN: metricsToken }), { errorReporter: reporter })
  })

  afterAll(async () => {
    await app.close()
  })

  it('keeps liveness independent of the database and fails readiness without it', async () => {
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200)
    const ready = await app.inject({ method: 'GET', url: '/ready' })
    expect(ready.statusCode).toBe(503)
    expect(ready.json()).toMatchObject({ status: 'unavailable' })
  })

  it('requires the metrics token and exposes request and realtime series', async () => {
    expect((await app.inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/metrics', headers: { authorization: 'Bearer nope' } })).statusCode).toBe(401)
    const res = await app.inject({ method: 'GET', url: '/metrics', headers: { authorization: `Bearer ${metricsToken}` } })
    expect(res.statusCode).toBe(200)
    expect(res.body).toContain('wato_http_requests_total{method="GET",route="/health",status="2xx"} 1')
    expect(res.body).toContain('wato_http_request_duration_seconds_count{method="GET",route="/health"} 1')
    expect(res.body).toContain('wato_realtime_connections 0')
    expect(res.body).toContain('# TYPE wato_realtime_events_sent_total counter')
  })

  it('reports 5xx errors but not client errors', async () => {
    await app.inject({ method: 'GET', url: '/nope' })
    await app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'bad' } })
    expect(captured).toHaveLength(0)
    const res = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'a@example.com', password: pw('any') } })
    expect(res.statusCode).toBeGreaterThanOrEqual(500)
    expect(captured.length).toBeGreaterThan(0)
  })

  it('reports not ready while draining', async () => {
    app.beginDrain()
    const res = await app.inject({ method: 'GET', url: '/ready' })
    expect(res.json()).toEqual({ status: 'draining' })
  })
})

describe('metrics are off without a token', () => {
  it('returns 404', async () => {
    const app = await buildApp(testEnv())
    try {
      expect((await app.inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(404)
    } finally {
      await app.close()
    }
  })
})

describe('observability env', () => {
  const base = {
    DATABASE_URL: dbUrl('u', pw('good'), 'localhost:5432', 'db'),
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    CODE_HASH_SECRET: 'b'.repeat(32),
  }

  it('validates Sentry, metrics and shutdown settings', () => {
    expect(loadEnv(base).SENTRY_DSN).toBeUndefined()
    expect(loadEnv(base).SHUTDOWN_TIMEOUT_MS).toBe(15000)
    expect(() => loadEnv({ ...base, SENTRY_DSN: 'not a url' })).toThrow(/SENTRY_DSN/)
    expect(() => loadEnv({ ...base, METRICS_TOKEN: 'short' })).toThrow(/METRICS_TOKEN/)
  })
})

describe('what gets reported', () => {
  it('reports bare 500s and framework 5xx errors but not deliberate 503s or client errors', async () => {
    const { default: Fastify } = await import('fastify')
    const { AppError, registerErrorHandling } = await import('../../src/lib/errors.js')
    const seen: unknown[] = []
    const app = Fastify()
    registerErrorHandling(app, (err) => void seen.push(err))
    app.get('/bug', async () => {
      throw new AppError(500, 'INTERNAL', 'x')
    })
    app.get('/down', async () => {
      throw new AppError(503, 'UNAVAILABLE', 'x')
    })
    app.get('/framework', async () => {
      throw Object.assign(new Error('upstream'), { statusCode: 502 })
    })
    app.get('/client', async () => {
      throw new AppError(404, 'NOT_FOUND', 'x')
    })
    for (const url of ['/down', '/client']) await app.inject({ method: 'GET', url })
    expect(seen).toHaveLength(0)
    for (const url of ['/bug', '/framework']) await app.inject({ method: 'GET', url })
    expect(seen).toHaveLength(2)
    await app.close()
  })
})
