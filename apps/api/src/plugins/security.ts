import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import fp from 'fastify-plugin'
import type { Redis } from 'ioredis'
import type { Env } from '../config/env.js'

export const securityPlugin = fp<{ env: Env; redis?: Redis | undefined }>(
  async (app, { env, redis }) => {
    // JSON-only API: nothing it returns should ever be rendered or framed.
    await app.register(helmet, {
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    })
    await app.register(cors, {
      origin: env.CORS_ORIGINS,
      credentials: true,
    })
    // Global per-IP backstop. Per-route and per-account limits live in lib/rate-limit.ts.
    await app.register(rateLimit, {
      max: env.RATE_LIMIT_MAX,
      timeWindow: env.RATE_LIMIT_WINDOW,
      nameSpace: 'wato:rl:global:',
      skipOnError: true,
      ...(redis && { redis }),
    })
  },
  { name: 'security' },
)
