import type { FastifyPluginAsync } from 'fastify'
import { healthResponseSchema } from '@wato/contracts'
import type { Env } from '../config/env.js'
import { safeEqual } from '../lib/crypto.js'
import type { Db } from '../lib/db.js'
import type { Metrics } from '../lib/metrics.js'

export interface HealthOptions {
  env: Env
  db: Db
  metrics: Metrics
  /** True once shutdown has started: readiness fails so the load balancer stops sending traffic. */
  isDraining: () => boolean
}

const DB_CHECK_TIMEOUT_MS = 2000

// Probes and scrapers hit these constantly and from a fixed address: keep them out of the global per-IP limiter.
const noLimit = { config: { rateLimit: false } }

export const healthRoutes: FastifyPluginAsync<HealthOptions> = async (app, { env, db, metrics, isDraining }) => {
  /** Liveness: the process is up. Never touches dependencies, so a database outage does not restart the pods. */
  app.get('/health', noLimit, async () =>
    healthResponseSchema.parse({
      status: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    }),
  )

  /** Readiness: can serve traffic (not draining, database reachable). */
  app.get('/ready', noLimit, async (req, reply) => {
    if (isDraining()) return reply.status(503).send({ status: 'draining' })
    try {
      await Promise.race([
        db.$queryRaw`SELECT 1`,
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), DB_CHECK_TIMEOUT_MS).unref()),
      ])
      return { status: 'ready' }
    } catch (err) {
      req.log.warn({ err }, 'readiness check failed')
      return reply.status(503).send({ status: 'unavailable', checks: { database: 'down' } })
    }
  })

  /** Prometheus text. Disabled (404) unless METRICS_TOKEN is set; then needs `Authorization: Bearer <token>`. */
  app.get('/metrics', noLimit, async (req, reply) => {
    const token = env.METRICS_TOKEN
    const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    if (!token) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Route not found', requestId: req.id } })
    if (!given || !safeEqual(given, token)) {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'Authentication required', requestId: req.id } })
    }
    return reply.type('text/plain; version=0.0.4').send(metrics.render())
  })
}
