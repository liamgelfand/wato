import { Prisma } from '@prisma/client'
import {
  appealPageSchema,
  appealRequestSchema,
  appealSchema,
  appealStrikeRequestSchema,
  createReportRequestSchema,
  idParamSchema,
  mutePageSchema,
  muteRequestSchema,
  muteSchema,
  paginationQuerySchema,
  reportReceiptSchema,
  safetyStatusSchema,
  userIdParamSchema,
  type Appeal,
} from '@wato/contracts'
import { badRequest, conflict, notFound } from '../lib/errors.js'
import { keysetAfter, toKeysetPage } from '../lib/pagination.js'
import type { Router } from '../lib/router.js'
import { publicUserSelect, toPublicUser } from '../services/profile.js'
import { createReport } from '../services/reports.js'

export const toAppeal = (a: {
  id: string
  kind: 'DISPUTE' | 'MODERATION'
  attemptId: string | null
  strikeId: string | null
  message: string
  status: 'OPEN' | 'UPHELD' | 'OVERTURNED'
  resolution: string | null
  createdAt: Date
  resolvedAt: Date | null
}): Appeal => ({
  id: a.id,
  kind: a.kind,
  attemptId: a.attemptId,
  strikeId: a.strikeId,
  message: a.message,
  status: a.status,
  resolution: a.resolution,
  createdAt: a.createdAt.toISOString(),
  resolvedAt: a.resolvedAt?.toISOString() ?? null,
})

const isUnique = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'

export function safetyRoutes(r: Router) {
  r.route({
    method: 'POST',
    url: '/reports',
    summary: 'Report a user, dare or clip (one report per target per person; may auto-hide at the threshold)',
    auth: 'adult',
    limits: [
      { name: 'report-user-hour', max: 20, windowSec: 3600, by: 'user' },
      { name: 'report-user-day', max: 60, windowSec: 86_400, by: 'user' },
      { name: 'report-ip-hour', max: 100, windowSec: 3600, by: 'ip' },
    ],
    body: createReportRequestSchema,
    response: reportReceiptSchema,
    status: 201,
    async handler({ ctx, user, body }) {
      const report = await createReport(ctx, user, body)
      return { id: report.id, createdAt: report.createdAt.toISOString() }
    },
  })

  r.route({
    method: 'GET',
    url: '/mutes',
    summary: 'Users you have muted',
    auth: 'adult',
    query: paginationQuerySchema,
    response: mutePageSchema,
    async handler({ ctx, user, query }) {
      const rows = await ctx.db.mute.findMany({
        where: { AND: [{ muterId: user.id, muted: { deletedAt: null, bannedAt: null } }, keysetAfter('createdAt', query.cursor)] },
        include: { muted: { select: publicUserSelect } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      })
      return toKeysetPage(rows, query.limit, (m) => m.createdAt, (m) => ({ user: toPublicUser(m.muted), createdAt: m.createdAt.toISOString() }))
    },
  })

  r.route({
    method: 'POST',
    url: '/mutes',
    summary: 'Mute a user: their clips and dares disappear from your feed and inbox (they are not told). Idempotent',
    auth: 'adult',
    limits: [{ name: 'mute-user', max: 60, windowSec: 3600, by: 'user' }],
    body: muteRequestSchema,
    response: muteSchema,
    status: 201,
    async handler({ ctx, user, body }) {
      if (body.userId === user.id) throw badRequest('INVALID_TARGET', 'You cannot mute yourself')
      const target = await ctx.db.user.findFirst({
        where: { id: body.userId, deletedAt: null, bannedAt: null, blocksMade: { none: { blockedId: user.id } } },
        select: publicUserSelect,
      })
      if (!target) throw notFound('User not found')
      const row = await ctx.db.mute.upsert({
        where: { muterId_mutedId: { muterId: user.id, mutedId: target.id } },
        create: { muterId: user.id, mutedId: target.id },
        update: {},
        select: { createdAt: true },
      })
      return { user: toPublicUser(target), createdAt: row.createdAt.toISOString() }
    },
  })

  r.route({
    method: 'DELETE',
    url: '/mutes/:userId',
    summary: 'Unmute a user (idempotent)',
    auth: 'adult',
    params: userIdParamSchema,
    status: 204,
    async handler({ ctx, user, params }) {
      await ctx.db.mute.deleteMany({ where: { muterId: user.id, mutedId: params.userId } })
    },
  })

  r.route({
    method: 'GET',
    url: '/safety/status',
    summary: 'Your strikes, active suspension and ban state (the ids you need to appeal)',
    auth: 'adult',
    response: safetyStatusSchema,
    async handler({ ctx, user }) {
      const now = ctx.now()
      const strikes = await ctx.db.strike.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: { id: true, reason: true, note: true, createdAt: true, expiresAt: true, revokedAt: true, appeals: { where: { userId: user.id }, select: { id: true } } },
      })
      return {
        strikes: strikes.map((s) => ({
          id: s.id,
          reason: s.reason,
          note: s.note,
          createdAt: s.createdAt.toISOString(),
          expiresAt: s.expiresAt.toISOString(),
          active: s.revokedAt === null && s.expiresAt > now,
          appealed: s.appeals.length > 0,
        })),
        suspendedUntil: user.suspendedUntil && user.suspendedUntil > now ? user.suspendedUntil.toISOString() : null,
        banned: false,
      }
    },
  })

  r.route({
    method: 'POST',
    url: '/attempts/:id/appeal',
    summary: 'Appeal a disputed clip (completer only, once). A moderator decides',
    auth: 'adult',
    limits: [{ name: 'appeal-user', max: 10, windowSec: 86_400, by: 'user' }],
    params: idParamSchema,
    body: appealRequestSchema,
    response: appealSchema,
    status: 201,
    async handler({ ctx, user, params, body }) {
      const attempt = await ctx.db.dareAttempt.findFirst({
        where: { id: params.id, userId: user.id },
        select: { id: true, status: true, hiddenAt: true },
      })
      if (!attempt || attempt.hiddenAt) throw notFound()
      if (attempt.status !== 'DISPUTED') throw conflict('INVALID_STATE', 'Only disputed clips can be appealed')
      try {
        return toAppeal(
          await ctx.db.appeal.create({ data: { userId: user.id, kind: 'DISPUTE', attemptId: attempt.id, message: body.message } }),
        )
      } catch (err) {
        if (isUnique(err)) throw conflict('ALREADY_APPEALED', 'You already appealed this')
        throw err
      }
    },
  })

  r.route({
    method: 'POST',
    url: '/appeals',
    summary: 'Appeal a strike (a takedown or suspension that came with it is reviewed again)',
    auth: 'adult',
    limits: [{ name: 'appeal-user', max: 10, windowSec: 86_400, by: 'user' }],
    body: appealStrikeRequestSchema,
    response: appealSchema,
    status: 201,
    async handler({ ctx, user, body }) {
      const strike = await ctx.db.strike.findFirst({ where: { id: body.strikeId, userId: user.id, revokedAt: null }, select: { id: true } })
      if (!strike) throw notFound()
      try {
        return toAppeal(
          await ctx.db.appeal.create({ data: { userId: user.id, kind: 'MODERATION', strikeId: strike.id, message: body.message } }),
        )
      } catch (err) {
        if (isUnique(err)) throw conflict('ALREADY_APPEALED', 'You already appealed this')
        throw err
      }
    },
  })

  r.route({
    method: 'GET',
    url: '/appeals',
    summary: 'Your appeals and their outcomes',
    auth: 'adult',
    query: paginationQuerySchema,
    response: appealPageSchema,
    async handler({ ctx, user, query }) {
      const rows = await ctx.db.appeal.findMany({
        where: { AND: [{ userId: user.id }, keysetAfter('createdAt', query.cursor)] },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      })
      return toKeysetPage(rows, query.limit, (a) => a.createdAt, toAppeal)
    },
  })
}
