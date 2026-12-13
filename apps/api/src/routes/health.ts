import type { FastifyPluginAsync } from 'fastify'
import { healthResponseSchema } from '@wato/contracts'

export const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get('/health', async () =>
    healthResponseSchema.parse({
      status: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    }),
  )
}
