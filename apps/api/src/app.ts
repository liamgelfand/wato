import Fastify, { type FastifyInstance } from 'fastify'
import type { Env } from './config/env.js'
import { securityPlugin } from './plugins/security.js'
import { healthRoutes } from './routes/health.js'

export async function buildApp(env: Env): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      ...(env.NODE_ENV === 'development' && {
        transport: { target: 'pino-pretty' },
      }),
    },
  })

  await app.register(securityPlugin, { env })
  await app.register(healthRoutes)

  return app
}
