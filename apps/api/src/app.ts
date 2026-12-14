import { randomUUID } from 'node:crypto'
import type { Writable } from 'node:stream'
import Fastify, { type FastifyInstance } from 'fastify'
import type { Env } from './config/env.js'
import { createDb, type Db } from './lib/db.js'
import { registerErrorHandling } from './lib/errors.js'
import { createRateStore, RateLimiter, type RateStore } from './lib/rate-limit.js'
import { Router, type AppContext, type RouteInfo } from './lib/router.js'
import { securityPlugin } from './plugins/security.js'
import { authRoutes } from './routes/auth.js'
import { blockRoutes, friendRoutes } from './routes/friends.js'
import { attemptRoutes } from './routes/attempts.js'
import { clipSocialRoutes } from './routes/clip-social.js'
import { dareRoutes } from './routes/dares.js'
import { dmRoutes } from './routes/dm.js'
import { feedRoutes } from './routes/feed.js'
import { groupRoutes } from './routes/groups.js'
import { healthRoutes } from './routes/health.js'
import { juryRoutes } from './routes/jury.js'
import { moderationRoutes } from './routes/moderation.js'
import { safetyRoutes } from './routes/safety.js'
import { userRoutes } from './routes/users.js'
import { webhookRoutes } from './routes/webhooks.js'
import { REALTIME_PATH, RealtimeHub } from './services/realtime.js'
import { AccessTokens } from './services/access-token.js'
import { createEmailSender, type EmailSender } from './services/email.js'
import { createMedia, type Media } from './services/media/index.js'
import { JwksOidcVerifier, type OidcVerifier } from './services/oidc.js'
import { Passwords } from './services/passwords.js'
import { createScreening, type Screening } from './services/screening/index.js'

declare module 'fastify' {
  interface FastifyInstance {
    routeTable: RouteInfo[]
    realtime: RealtimeHub
  }
  interface FastifyRequest {
    /** Raw JSON body, kept for webhook signature verification. */
    rawBody?: string
  }
}

/** Everything with side effects can be replaced, which is how tests avoid the network. */
export interface AppDeps {
  db?: Db
  email?: EmailSender
  oidc?: OidcVerifier
  media?: Media
  screen?: Screening
  rateStore?: RateStore
  now?: () => Date
  logStream?: Writable
}

const REQUEST_ID = /^[\w.-]{8,64}$/

export async function buildApp(env: Env, deps: AppDeps = {}): Promise<FastifyInstance> {
  const app = Fastify({
    trustProxy: env.TRUST_PROXY_HOPS > 0 ? (_addr: string, hop: number) => hop < env.TRUST_PROXY_HOPS : false,
    bodyLimit: 100 * 1024,
    genReqId: (req) => {
      const incoming = req.headers['x-request-id']
      return typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID()
    },
    logger: {
      level: env.LOG_LEVEL,
      // Defence in depth: handlers never log bodies, but if one ever does, secrets stay out.
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'password',
          'newPassword',
          'refreshToken',
          'accessToken',
          'idToken',
          'token',
          'code',
          'nonce',
          'email',
          '*.password',
          '*.newPassword',
          '*.refreshToken',
          '*.accessToken',
          '*.idToken',
          '*.token',
          '*.code',
          '*.nonce',
          '*.email',
        ],
        censor: '[redacted]',
      },
      serializers: {
        // Path only: query strings are dropped from logs.
        req: (req) => ({ method: req.method, url: String(req.url).split('?')[0], remoteAddress: req.ip }),
      },
      ...(deps.logStream
        ? { stream: deps.logStream }
        : env.NODE_ENV === 'development' && { transport: { target: 'pino-pretty' } }),
    },
  })

  // Tolerate empty bodies on JSON POSTs (e.g. logout) while still rejecting malformed JSON.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    req.rawBody = body as string
    if (body === '') return done(null, undefined)
    try {
      done(null, JSON.parse(body as string))
    } catch {
      done(Object.assign(new Error('Malformed JSON'), { statusCode: 400 }), undefined)
    }
  })

  app.addHook('onRequest', async (req, reply) => {
    void reply.header('x-request-id', req.id)
  })
  app.addHook('onSend', async (_req, reply) => {
    void reply.header('cache-control', 'no-store')
  })
  registerErrorHandling(app)

  const ownedDb = deps.db ? null : createDb(env.DATABASE_URL)
  const db = deps.db ?? (ownedDb as NonNullable<typeof ownedDb>).prisma
  const redisStore = deps.rateStore ? { store: deps.rateStore } : createRateStore(env.REDIS_URL)
  const limiter = new RateLimiter(redisStore.store, (err) => app.log.error({ err }, 'rate limit store failed; using in-memory fallback'))

  const ctx: AppContext = {
    env,
    db,
    limiter,
    email: deps.email ?? createEmailSender(env),
    oidc: deps.oidc ?? new JwksOidcVerifier(env),
    tokens: new AccessTokens(env),
    passwords: new Passwords(env.BCRYPT_COST),
    media: deps.media ?? createMedia(env),
    screen: deps.screen ?? createScreening(),
    realtime: new RealtimeHub(() => ctx, app.log),
    now: deps.now ?? (() => new Date()),
  }

  await app.register(securityPlugin, { env, redis: 'redis' in redisStore ? redisStore.redis : undefined })
  await app.register(healthRoutes)

  const router = new Router(app, ctx)
  authRoutes(router)
  userRoutes(router)
  friendRoutes(router)
  blockRoutes(router)
  groupRoutes(router)
  dareRoutes(router)
  attemptRoutes(router)
  feedRoutes(router)
  safetyRoutes(router)
  juryRoutes(router)
  moderationRoutes(router)
  clipSocialRoutes(router)
  dmRoutes(router)
  webhookRoutes(router)
  // The WebSocket is not a Fastify route (it is upgraded on the HTTP server), but belongs in the route table.
  router.table.push({
    method: 'GET',
    url: REALTIME_PATH,
    summary: 'WebSocket for live comments, reactions and new DMs (first message authenticates with the access token)',
    auth: 'user',
    status: 101,
    limits: ['realtime-connect-ip: 60/60s per ip'],
  })
  ctx.realtime.attach(app.server)
  app.decorate('realtime', ctx.realtime)
  app.decorate('routeTable', router.table)

  app.addHook('onClose', async () => {
    await ctx.realtime.close()
    await limiter.close()
    await ownedDb?.close()
  })

  return app
}
