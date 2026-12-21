import { randomUUID } from 'node:crypto'
import type { Writable } from 'node:stream'
import Fastify, { type FastifyInstance } from 'fastify'
import type { Env } from './config/env.js'
import { createDb, type Db } from './lib/db.js'
import { createSentryReporter, noopReporter, type ErrorReporter } from './lib/error-reporter.js'
import { registerErrorHandling } from './lib/errors.js'
import { Metrics } from './lib/metrics.js'
import { createRateStore, RateLimiter, type RateStore } from './lib/rate-limit.js'
import { Router, type AppContext, type RouteInfo } from './lib/router.js'
import { securityPlugin } from './plugins/security.js'
import { authRoutes } from './routes/auth.js'
import { blockRoutes, friendRoutes } from './routes/friends.js'
import { attemptRoutes } from './routes/attempts.js'
import { clipCountRoutes } from './routes/clip-counts.js'
import { clipSocialRoutes } from './routes/clip-social.js'
import { dareRoutes } from './routes/dares.js'
import { dmRoutes } from './routes/dm.js'
import { feedRoutes } from './routes/feed.js'
import { groupRoutes } from './routes/groups.js'
import { healthRoutes } from './routes/health.js'
import { juryRoutes } from './routes/jury.js'
import { localMediaRoutes } from './routes/local-media.js'
import { moderationRoutes } from './routes/moderation.js'
import { safetyRoutes } from './routes/safety.js'
import { userRoutes } from './routes/users.js'
import { webhookRoutes } from './routes/webhooks.js'
import { REALTIME_PATH, RealtimeHub } from './services/realtime.js'
import { AccessTokens } from './services/access-token.js'
import { createEmailSender, type EmailSender } from './services/email.js'
import { createMedia, type Media } from './services/media/index.js'
import { localMediaConfig } from './services/media/local.js'
import { JwksOidcVerifier, type OidcVerifier } from './services/oidc.js'
import { Passwords } from './services/passwords.js'
import { createMatchProvider, type MatchProvider } from './services/match.js'
import { createScreening, type Screening } from './services/screening/index.js'

declare module 'fastify' {
  interface FastifyInstance {
    routeTable: RouteInfo[]
    realtime: RealtimeHub
    metrics: Metrics
    errorReporter: ErrorReporter
    /** Fails /ready so the load balancer stops routing here; call before closing the server. */
    beginDrain: () => void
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
  match?: MatchProvider
  rateStore?: RateStore
  now?: () => Date
  logStream?: Writable
  errorReporter?: ErrorReporter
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
          'req.headers["x-api-key"]',
          'res.headers["set-cookie"]',
          'password',
          'newPassword',
          'refreshToken',
          'accessToken',
          'idToken',
          'token',
          'code',
          'nonce',
          'email',
          'dateOfBirth',
          '*.dateOfBirth',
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
  const metrics = new Metrics()
  metrics.describe('wato_http_requests_total', 'HTTP requests by method, route pattern and status class')
  metrics.describe('wato_http_request_duration_seconds', 'HTTP request latency by method and route pattern')
  metrics.describe('wato_unhandled_errors_total', 'Responses that failed with an unexpected 500 (bugs, not deliberate 502/503)')
  metrics.gauge('wato_process_uptime_seconds', 'Process uptime', () => process.uptime())
  metrics.gauge('wato_process_resident_memory_bytes', 'Resident set size', () => process.memoryUsage.rss())

  const errorReporter =
    deps.errorReporter ??
    (env.SENTRY_DSN
      ? createSentryReporter({ dsn: env.SENTRY_DSN, environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV, release: env.SENTRY_RELEASE })
      : noopReporter)
  let draining = false

  app.addHook('onResponse', async (req, reply) => {
    // The route pattern (not the URL) keeps label cardinality bounded.
    const route = req.routeOptions?.url ?? 'unmatched'
    metrics.inc('wato_http_requests_total', { method: req.method, route, status: `${Math.floor(reply.statusCode / 100)}xx` })
    metrics.observe('wato_http_request_duration_seconds', reply.elapsedTime / 1000, { method: req.method, route })
  })
  registerErrorHandling(app, (err, req) => {
    metrics.inc('wato_unhandled_errors_total')
    errorReporter.capture(err, { requestId: req.id, method: req.method, route: req.routeOptions?.url })
  })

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
    match: deps.match ?? createMatchProvider(env),
    realtime: new RealtimeHub(() => ctx, app.log),
    now: deps.now ?? (() => new Date()),
  }

  await app.register(securityPlugin, { env, redis: 'redis' in redisStore ? redisStore.redis : undefined })
  await app.register(healthRoutes, { env, db, metrics, isDraining: () => draining })

  if (env.MEDIA_PROVIDER === 'local') await app.register(localMediaRoutes, { ctx, cfg: localMediaConfig(env) })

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
  clipCountRoutes(router)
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
  const stats = ctx.realtime.stats
  metrics.gauge('wato_realtime_connections', 'Open WebSocket connections', () => ctx.realtime.connections)
  metrics.gauge('wato_realtime_connections_total', 'WebSocket connections accepted since start', () => stats.connections, 'counter')
  metrics.gauge('wato_realtime_messages_received_total', 'WebSocket messages received from clients', () => stats.inbound, 'counter')
  metrics.gauge('wato_realtime_events_sent_total', 'Realtime events delivered to clients', () => stats.sent, 'counter')
  metrics.gauge('wato_realtime_slow_consumers_total', 'Sockets dropped for not reading fast enough', () => stats.slowConsumers, 'counter')
  app.decorate('metrics', metrics)
  app.decorate('errorReporter', errorReporter)
  app.decorate('beginDrain', () => {
    draining = true
  })
  app.decorate('realtime', ctx.realtime)
  app.decorate('routeTable', router.table)

  app.addHook('onClose', async () => {
    await ctx.realtime.close()
    await errorReporter.flush()
    await limiter.close()
    await ownedDb?.close()
  })

  return app
}
