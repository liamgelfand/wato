import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z, ZodError } from 'zod'
import type { Env } from '../config/env.js'
import type { AccessTokens } from '../services/access-token.js'
import type { EmailSender } from '../services/email.js'
import type { Media } from '../services/media/index.js'
import type { Passwords } from '../services/passwords.js'
import type { RealtimeHub } from '../services/realtime.js'
import type { MatchProvider } from '../services/match.js'
import type { Screening } from '../services/screening/index.js'
import type { OidcVerifier } from '../services/oidc.js'
import type { Db } from './db.js'
import { AppError, forbidden, unauthorized } from './errors.js'
import type { RateLimiter, RateRule } from './rate-limit.js'

export interface AppContext {
  env: Env
  db: Db
  limiter: RateLimiter
  email: EmailSender
  oidc: OidcVerifier
  tokens: AccessTokens
  passwords: Passwords
  media: Media
  screen: Screening
  match: MatchProvider
  realtime: RealtimeHub
  now: () => Date
}

export interface AuthUser {
  id: string
  email: string
  username: string
  name: string | null
  avatarUrl: string | null
  bio: string | null
  isPrivate: boolean
  hasPassword: boolean
  campusId: string | null
  campus: { slug: string; name: string } | null
  emailVerifiedAt: Date | null
  eduVerifiedAt: Date | null
  ageConfirmedAt: Date | null
  createdAt: Date
  role: 'USER' | 'MODERATOR' | 'ADMIN'
  suspendedUntil: Date | null
  sessionId: string
}

/** `public` must be stated explicitly: a route without an auth level does not compile. */
/** `moderator` admits MODERATOR and ADMIN; `admin` admits ADMIN only. Neither requires the age gate. */
export type AuthMode = 'public' | 'user' | 'adult' | 'moderator' | 'admin'

export interface LimitRule extends RateRule {
  by: 'ip' | 'user'
}

type Out<S extends z.ZodType | undefined> = S extends z.ZodType ? z.output<S> : undefined

export interface RouteDef<
  A extends AuthMode,
  P extends z.ZodType | undefined,
  Q extends z.ZodType | undefined,
  B extends z.ZodType | undefined,
  R extends z.ZodType | undefined,
> {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  url: string
  summary: string
  auth: A
  limits?: LimitRule[]
  params?: P
  query?: Q
  body?: B
  /** Omit together with `status: 204` for empty responses. */
  response?: R
  status?: 200 | 201 | 202 | 204
  handler: (c: {
    req: FastifyRequest
    reply: FastifyReply
    user: A extends 'public' ? null : AuthUser
    params: Out<P>
    query: Out<Q>
    body: Out<B>
    ctx: AppContext
    /** For limits keyed on request content, e.g. the target account. */
    limit: (rule: RateRule, subject: string) => Promise<void>
  }) => Promise<R extends z.ZodType ? z.input<R> : void>
}

export interface RouteInfo {
  method: string
  url: string
  summary: string
  auth: AuthMode
  status: number
  limits: string[]
}

export async function authenticate(ctx: AppContext, req: FastifyRequest): Promise<AuthUser> {
  const header = req.headers.authorization
  if (!header?.startsWith('Bearer ')) throw unauthorized()
  return authenticateToken(ctx, header.slice(7))
}

/** Verifies an access token and loads its live session and user. Shared by REST and the realtime socket. */
export async function authenticateToken(ctx: AppContext, token: string): Promise<AuthUser> {
  const claims = await ctx.tokens.verify(token)
  if (!claims) throw unauthorized('INVALID_TOKEN', 'Invalid or expired token')
  return loadSessionUser(ctx, claims)
}

/** The user behind a live session; throws when the session or user is gone, revoked, expired or banned. */
export async function loadSessionUser(ctx: AppContext, claims: { userId: string; sessionId: string }): Promise<AuthUser> {
  // Re-read the user and the session on every request so deletion, logout and revocation take effect
  // immediately instead of waiting for the access token to expire (SECURITY-REVIEW H3).
  const session = await ctx.db.mobileRefreshToken.findFirst({
    where: {
      familyId: claims.sessionId,
      userId: claims.userId,
      revokedAt: null,
      expiresAt: { gt: ctx.now() },
      user: { deletedAt: null },
    },
    select: {
      user: {
        select: {
          id: true,
          email: true,
          username: true,
          name: true,
          avatarUrl: true,
          bio: true,
          isPrivate: true,
          password: true,
          campusId: true,
          campus: { select: { slug: true, name: true } },
          emailVerifiedAt: true,
          eduVerifiedAt: true,
          ageConfirmedAt: true,
          createdAt: true,
          role: true,
          suspendedUntil: true,
          bannedAt: true,
        },
      },
    },
  })
  if (!session) throw unauthorized('INVALID_TOKEN', 'Invalid or expired token')
  const { password, bannedAt, ...user } = session.user
  if (bannedAt) throw forbidden('ACCOUNT_BANNED', 'This account has been banned')
  return { ...user, hasPassword: password !== null, sessionId: claims.sessionId }
}

export class Router {
  readonly table: RouteInfo[] = []

  constructor(
    private readonly app: FastifyInstance,
    private readonly ctx: AppContext,
  ) {}

  route<
    A extends AuthMode,
    P extends z.ZodType | undefined = undefined,
    Q extends z.ZodType | undefined = undefined,
    B extends z.ZodType | undefined = undefined,
    R extends z.ZodType | undefined = undefined,
  >(def: RouteDef<A, P, Q, B, R>): void {
    const status = def.status ?? 200
    this.table.push({
      method: def.method,
      url: def.url,
      summary: def.summary,
      auth: def.auth,
      status,
      limits: (def.limits ?? []).map((l) => `${l.name}: ${l.max}/${l.windowSec}s per ${l.by}`),
    })

    const { ctx } = this
    this.app.route({
      method: def.method,
      url: def.url,
      handler: async (req, reply) => {
        const limit = (rule: RateRule, subject: string) => ctx.limiter.check(rule, subject)
        for (const rule of def.limits ?? []) if (rule.by === 'ip') await limit(rule, req.ip)

        let user: AuthUser | null = null
        if (def.auth !== 'public') {
          user = await authenticate(ctx, req)
          if (def.auth === 'moderator' && user.role === 'USER') throw forbidden()
          if (def.auth === 'admin' && user.role !== 'ADMIN') throw forbidden()
          if (def.auth === 'adult' && !user.ageConfirmedAt) {
            throw forbidden('AGE_CONFIRMATION_REQUIRED', 'Confirm you are 18 or older to use this feature')
          }
        }
        for (const rule of def.limits ?? []) if (rule.by === 'user' && user) await limit(rule, user.id)

        const result = await def.handler({
          req,
          reply,
          user: user as never,
          params: (def.params ? def.params.parse(req.params) : undefined) as Out<P>,
          query: (def.query ? def.query.parse(req.query) : undefined) as Out<Q>,
          body: (def.body ? def.body.parse(req.body) : undefined) as Out<B>,
          ctx,
          limit,
        })

        if (status === 204 || !def.response) return reply.status(status).send()
        try {
          return reply.status(status).send(def.response.parse(result))
        } catch (err) {
          if (err instanceof ZodError) {
            req.log.error({ route: def.url, issues: err.issues.map((i) => i.path.join('.')) }, 'response contract violation')
            throw new AppError(500, 'INTERNAL', 'Something went wrong')
          }
          throw err
        }
      },
    })
  }
}
