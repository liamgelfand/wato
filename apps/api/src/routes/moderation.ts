import type { Prisma, SafetyTargetType } from '@prisma/client'
import { z } from 'zod'
import {
  auditLogQuerySchema,
  auditPageSchema,
  banUserRequestSchema,
  idParamSchema,
  juryCaseResultSchema,
  moderationActionResultSchema,
  moderationAppealPageSchema,
  moderationAppealQuerySchema,
  moderationQueueQuerySchema,
  moderationReportPageSchema,
  openJuryCaseRequestSchema,
  resolveAppealRequestSchema,
  resolveReportRequestSchema,
  restoreRequestSchema,
  takedownRequestSchema,
  type SafetyReason,
} from '@wato/contracts'
import { badRequest, conflict, notFound } from '../lib/errors.js'
import { keysetAfter, toKeysetPage } from '../lib/pagination.js'
import type { AppContext, AuthUser, Router } from '../lib/router.js'
import { assertCanActOn, audit, banUser, isHideType, issueStrike, placeHold, releaseHolds, resolveTarget, STRIKE_BAN_NOTE, type HideType } from '../services/moderation.js'
import { closeDueJuryCases, openJuryCase } from '../services/jury.js'
import { publicUserSelect, toPublicUser } from '../services/profile.js'
import { HIGH_PRIORITY_REASONS } from '../services/reports.js'
import { toAppeal } from './safety.js'

const MOD_LIMIT = [{ name: 'moderation-user', max: 1200, windowSec: 3600, by: 'user' as const }]

interface ActionResult {
  hidden: boolean
  strikeIssued: boolean
  userSuspendedUntil: string | null
  userBanned: boolean
}

/** Hide and/or strike inside one audited unit. The owner is re-read so staff protections always apply. */
async function takeAction(
  ctx: AppContext,
  actor: AuthUser,
  input: { targetType: SafetyTargetType; targetId: string; reason: SafetyReason; hide: boolean; strike: boolean; note?: string },
): Promise<ActionResult> {
  const target = await resolveTarget(ctx.db, input.targetType, input.targetId)
  await assertCanActOn(ctx.db, actor, target.ownerId)
  let hidden = target.hidden
  // A takedown with a strike ties its hold to that strike (so an overturned appeal releases exactly it);
  // a plain takedown is a moderator hold that only a moderator restoration releases.
  const tied = input.hide && input.strike && input.targetType !== 'USER'
  if (input.hide && input.targetType !== 'USER') {
    if (!tied) {
      await ctx.db.$transaction(async (tx) => {
        await placeHold(tx, input.targetType as HideType, input.targetId, 'MODERATOR', ctx.now())
        await audit(tx, { actorId: actor.id, action: 'TAKEDOWN', targetType: input.targetType, targetId: input.targetId, meta: { reason: input.reason, note: input.note ?? null } })
      })
    }
    hidden = true
  }
  const result: ActionResult = { hidden, strikeIssued: false, userSuspendedUntil: null, userBanned: false }
  if (input.strike) {
    const s = await issueStrike(ctx, {
      userId: target.ownerId,
      reason: input.reason,
      targetType: input.targetType,
      targetId: input.targetId,
      issuedById: actor.id,
      note: input.note,
      hideTarget: tied,
    })
    if (tied) await audit(ctx.db, { actorId: actor.id, action: 'TAKEDOWN', targetType: input.targetType, targetId: input.targetId, meta: { reason: input.reason, note: input.note ?? null, strikeId: s.strikeId } })
    result.strikeIssued = true
    result.userSuspendedUntil = s.suspendedUntil?.toISOString() ?? null
    result.userBanned = s.banned
  }
  return result
}

export function moderationRoutes(r: Router) {
  r.route({
    method: 'GET',
    url: '/moderation/reports',
    summary: 'Moderation queue: reports newest first; filter to HIGH priority (consent, sexual) to work them first',
    auth: 'moderator',
    limits: MOD_LIMIT,
    query: moderationQueueQuerySchema,
    response: moderationReportPageSchema,
    async handler({ ctx, query }) {
      const priority: Prisma.SafetyReportWhereInput =
        query.priority === 'HIGH'
          ? { reason: { in: HIGH_PRIORITY_REASONS } }
          : query.priority === 'NORMAL'
            ? { reason: { notIn: HIGH_PRIORITY_REASONS } }
            : {}
      const rows = await ctx.db.safetyReport.findMany({
        where: {
          AND: [{ status: query.status, ...(query.targetType && { targetType: query.targetType }) }, priority, keysetAfter('createdAt', query.cursor)],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
        include: { owner: { select: publicUserSelect } },
      })
      const page = rows.slice(0, query.limit)
      const idsOf = (type: SafetyTargetType) => page.filter((p) => p.targetType === type).map((p) => p.targetId)
      const [counts, dares, attempts, comments, messages] = await Promise.all([
        Promise.all(page.map((p) => ctx.db.safetyReport.count({ where: { targetType: p.targetType, targetId: p.targetId, reporterId: { not: null } } }))),
        ctx.db.dare.findMany({ where: { id: { in: idsOf('DARE') }, hiddenAt: { not: null } }, select: { id: true } }),
        ctx.db.dareAttempt.findMany({ where: { id: { in: idsOf('CLIP') }, hiddenAt: { not: null } }, select: { id: true } }),
        ctx.db.clipComment.findMany({ where: { id: { in: idsOf('COMMENT') } }, select: { id: true, body: true, hiddenAt: true } }),
        ctx.db.directMessage.findMany({ where: { id: { in: idsOf('MESSAGE') } }, select: { id: true, body: true, hiddenAt: true } }),
      ])
      const hiddenIds = new Set([...dares, ...attempts, ...[...comments, ...messages].filter((x) => x.hiddenAt)].map((x) => x.id))
      const previews = new Map([...comments, ...messages].map((x) => [x.id, x.body]))
      const countOf = new Map(page.map((p, i) => [p.id, counts[i] ?? 0]))
      return toKeysetPage(rows, query.limit, (p) => p.createdAt, (p) => ({
        id: p.id,
        targetType: p.targetType,
        targetId: p.targetId,
        owner: p.owner ? toPublicUser(p.owner) : null,
        reason: p.reason,
        details: p.details,
        status: p.status,
        targetReportCount: countOf.get(p.id) ?? 0,
        targetHidden: hiddenIds.has(p.targetId),
        priority: HIGH_PRIORITY_REASONS.includes(p.reason) ? ('HIGH' as const) : ('NORMAL' as const),
        automated: p.reporterId === null,
        preview: previews.get(p.targetId) ?? null,
        resolution: p.resolution,
        createdAt: p.createdAt.toISOString(),
      }))
    },
  })

  r.route({
    method: 'POST',
    url: '/moderation/reports/:id/resolve',
    summary: 'Resolve a report and every other open report on the same target (dismiss, hide, remove and strike, or strike the user)',
    auth: 'moderator',
    limits: MOD_LIMIT,
    params: idParamSchema,
    body: resolveReportRequestSchema,
    response: moderationActionResultSchema,
    async handler({ ctx, user, params, body }) {
      const report = await ctx.db.safetyReport.findUnique({ where: { id: params.id } })
      if (!report) throw notFound()
      if (report.status !== 'OPEN') throw conflict('INVALID_STATE', 'This report is already resolved')
      const now = ctx.now()
      const type = report.targetType

      let result: ActionResult
      if (body.action === 'DISMISS') {
        const target = await resolveTarget(ctx.db, type, report.targetId).catch(() => null)
        // Same protections as every other action: no dismissing reports about yourself or (unless admin) staff.
        if (target) await assertCanActOn(ctx.db, user, target.ownerId)
        // A dismissed report lifts an automatic hide: a moderator looked and found nothing wrong.
        // Only the automatic and screening holds lift: a moderator takedown or a strike's hold stays.
        let hidden = target?.hidden ?? false
        if (target && type !== 'USER' && hidden) {
          await ctx.db.$transaction(async (tx) => {
            if (await releaseHolds(tx, type, report.targetId, now, { sources: ['AUTO_REPORTS', 'SCREENING'] })) {
              await audit(tx, { actorId: user.id, action: 'RESTORE', targetType: type, targetId: report.targetId, meta: { via: 'dismiss' } })
            }
          })
          hidden = (await resolveTarget(ctx.db, type, report.targetId)).hidden
        }
        result = { hidden, strikeIssued: false, userSuspendedUntil: null, userBanned: false }
      } else {
        if (body.action === 'HIDE' && type === 'USER') throw badRequest('INVALID_ACTION', 'Users cannot be hidden; strike or ban them')
        result = await takeAction(ctx, user, {
          targetType: type,
          targetId: report.targetId,
          reason: report.reason,
          hide: body.action === 'HIDE' || body.action === 'REMOVE_AND_STRIKE',
          strike: body.action === 'REMOVE_AND_STRIKE' || body.action === 'STRIKE_USER',
          note: body.note,
        })
      }

      await ctx.db.$transaction(async (tx) => {
        await tx.safetyReport.updateMany({
          where: { targetType: type, targetId: report.targetId, status: 'OPEN' },
          data: {
            status: body.action === 'DISMISS' ? 'DISMISSED' : 'ACTIONED',
            resolvedById: user.id,
            resolvedAt: now,
            resolution: body.action,
          },
        })
        await audit(tx, { actorId: user.id, action: `REPORT_${body.action}`, targetType: type, targetId: report.targetId, meta: { reportId: report.id, note: body.note ?? null } })
      })
      return result
    },
  })

  r.route({
    method: 'POST',
    url: '/moderation/takedowns',
    summary: 'Take down a dare, clip, comment or message immediately (consent requests, urgent reports), optionally with a strike',
    auth: 'moderator',
    limits: MOD_LIMIT,
    body: takedownRequestSchema,
    response: moderationActionResultSchema,
    async handler({ ctx, user, body }) {
      return takeAction(ctx, user, { targetType: body.targetType, targetId: body.targetId, reason: body.reason, hide: true, strike: body.strike, note: body.note })
    },
  })

  r.route({
    method: 'POST',
    url: '/moderation/restorations',
    summary: 'Restore a hidden dare, clip, comment or message',
    auth: 'moderator',
    limits: MOD_LIMIT,
    body: restoreRequestSchema,
    status: 204,
    async handler({ ctx, user, body }) {
      const target = await resolveTarget(ctx.db, body.targetType, body.targetId)
      await assertCanActOn(ctx.db, user, target.ownerId)
      await ctx.db.$transaction(async (tx) => {
        if (!target.hidden) throw conflict('INVALID_STATE', 'This content is not hidden')
        await releaseHolds(tx, body.targetType, body.targetId, ctx.now())
        await audit(tx, { actorId: user.id, action: 'RESTORE', targetType: body.targetType, targetId: body.targetId, meta: { note: body.note ?? null } })
      })
    },
  })

  r.route({
    method: 'GET',
    url: '/moderation/appeals',
    summary: 'Appeals awaiting a decision',
    auth: 'moderator',
    limits: MOD_LIMIT,
    query: moderationAppealQuerySchema,
    response: moderationAppealPageSchema,
    async handler({ ctx, query }) {
      const rows = await ctx.db.appeal.findMany({
        where: { AND: [{ status: query.status }, keysetAfter('createdAt', query.cursor)] },
        include: { user: { select: publicUserSelect } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      })
      return toKeysetPage(rows, query.limit, (a) => a.createdAt, (a) => ({ ...toAppeal(a), user: toPublicUser(a.user) }))
    },
  })

  r.route({
    method: 'POST',
    url: '/moderation/appeals/:id/resolve',
    summary: 'Decide an appeal: uphold the original decision or overturn it (clip confirmed, or strike revoked and content restored)',
    auth: 'moderator',
    limits: MOD_LIMIT,
    params: idParamSchema,
    body: resolveAppealRequestSchema,
    status: 204,
    async handler({ ctx, user, params, body }) {
      const appeal = await ctx.db.appeal.findUnique({ where: { id: params.id }, include: { strike: true } })
      if (!appeal) throw notFound()
      if (appeal.userId === user.id) throw badRequest('INVALID_TARGET', 'You cannot decide your own appeal')
      const now = ctx.now()
      await ctx.db.$transaction(async (tx) => {
        const claimed = await tx.appeal.updateMany({
          where: { id: appeal.id, status: 'OPEN' },
          data: { status: body.decision === 'OVERTURN' ? 'OVERTURNED' : 'UPHELD', resolvedById: user.id, resolvedAt: now, resolution: body.note ?? null },
        })
        if (claimed.count === 0) throw conflict('INVALID_STATE', 'This appeal is already decided')
        if (body.decision === 'OVERTURN') {
          if (appeal.kind === 'DISPUTE' && appeal.attemptId) {
            await tx.dareAttempt.updateMany({
              where: { id: appeal.attemptId, status: 'DISPUTED' },
              data: { status: 'CONFIRMED', decidedAt: now, decisionReason: null },
            })
          }
          if (appeal.kind === 'MODERATION' && appeal.strike) {
            await tx.strike.update({ where: { id: appeal.strike.id }, data: { revokedAt: now } })
            const { targetType, targetId } = appeal.strike
            // Release only the hold this strike created. Other strikes, moderator takedowns, report
            // thresholds and screening holds on the same content keep it hidden.
            if (isHideType(targetType) && targetId) {
              if (await releaseHolds(tx, targetType, targetId, now, { strikeId: appeal.strike.id })) {
                await audit(tx, { actorId: user.id, action: 'RESTORE', targetType, targetId, meta: { via: 'appeal', strikeId: appeal.strike.id } })
              }
            }
            // Lift a suspension that the revoked strike was the reason for.
            const active = await tx.strike.count({ where: { userId: appeal.userId, revokedAt: null, expiresAt: { gt: now } } })
            if (active < 2) await tx.user.updateMany({ where: { id: appeal.userId, suspendedUntil: { not: null } }, data: { suspendedUntil: null } })
            // Lift a ban that the strike limit caused, if the user is back under it. Admin bans stay.
            if (active < 3) {
              const ban = await tx.auditLog.findFirst({ where: { action: 'USER_BAN', targetId: appeal.userId }, orderBy: { createdAt: 'desc' }, select: { meta: true } })
              if ((ban?.meta as { note?: string } | null)?.note === STRIKE_BAN_NOTE) {
                const lifted = await tx.user.updateMany({ where: { id: appeal.userId, bannedAt: { not: null } }, data: { bannedAt: null } })
                if (lifted.count === 1) await audit(tx, { actorId: user.id, action: 'USER_UNBAN', targetType: 'USER', targetId: appeal.userId, meta: { via: 'appeal', strikeId: appeal.strike.id } })
              }
            }
          }
        }
        await audit(tx, { actorId: user.id, action: `APPEAL_${body.decision}`, targetType: 'APPEAL', targetId: appeal.id, meta: { kind: appeal.kind, userId: appeal.userId } })
      })
    },
  })

  r.route({
    method: 'POST',
    url: '/moderation/jury-cases',
    summary: 'Open a blind jury case for a posted clip (public challenges). Draws jurors who are not participants or their friends',
    auth: 'moderator',
    limits: MOD_LIMIT,
    body: openJuryCaseRequestSchema,
    response: juryCaseResultSchema,
    status: 201,
    async handler({ ctx, user, body }) {
      const id = await openJuryCase(ctx, body.attemptId, user.id)
      const c = await ctx.db.juryCase.findUniqueOrThrow({ where: { id }, select: { id: true, status: true, outcome: true, assignments: { select: { vote: true } } } })
      return { id: c.id, status: c.status, outcome: c.outcome, jurors: c.assignments.length, votes: c.assignments.filter((a) => a.vote).length }
    },
  })

  r.route({
    method: 'POST',
    url: '/moderation/jury-cases/close-due',
    summary: 'Close every jury case past its deadline (also safe to call from a scheduler)',
    auth: 'moderator',
    limits: MOD_LIMIT,
    response: z.object({ closed: z.number().int() }),
    async handler({ ctx }) {
      return { closed: await closeDueJuryCases(ctx) }
    },
  })

  r.route({
    method: 'POST',
    url: '/moderation/users/:id/ban',
    summary: 'Ban an account (admins only): sessions are revoked and the user disappears from every read path',
    auth: 'admin',
    limits: MOD_LIMIT,
    params: idParamSchema,
    body: banUserRequestSchema,
    status: 204,
    async handler({ ctx, user, params, body }) {
      const target = await resolveTarget(ctx.db, 'USER', params.id)
      await assertCanActOn(ctx.db, user, target.ownerId)
      await ctx.db.$transaction((tx) => banUser(ctx, tx, params.id, user.id, body.note))
    },
  })

  r.route({
    method: 'POST',
    url: '/moderation/users/:id/unban',
    summary: 'Lift a ban and any suspension (admins only)',
    auth: 'admin',
    limits: MOD_LIMIT,
    params: idParamSchema,
    body: banUserRequestSchema,
    status: 204,
    async handler({ ctx, user, params, body }) {
      const { count } = await ctx.db.user.updateMany({ where: { id: params.id, bannedAt: { not: null } }, data: { bannedAt: null, suspendedUntil: null } })
      if (count === 0) throw notFound()
      await audit(ctx.db, { actorId: user.id, action: 'USER_UNBAN', targetType: 'USER', targetId: params.id, meta: body.note ? { note: body.note } : undefined })
    },
  })

  r.route({
    method: 'GET',
    url: '/moderation/audit-log',
    summary: 'Append-only log of moderation and enforcement actions (admins only)',
    auth: 'admin',
    limits: MOD_LIMIT,
    query: auditLogQuerySchema,
    response: auditPageSchema,
    async handler({ ctx, query }) {
      const rows = await ctx.db.auditLog.findMany({
        where: {
          AND: [
            { ...(query.targetType && { targetType: query.targetType }), ...(query.targetId && { targetId: query.targetId }) },
            keysetAfter('createdAt', query.cursor),
          ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      })
      return toKeysetPage(rows, query.limit, (e) => e.createdAt, (e) => ({
        id: e.id,
        actorId: e.actorId,
        action: e.action,
        targetType: e.targetType,
        targetId: e.targetId,
        meta: (e.meta ?? null) as Record<string, unknown> | null,
        createdAt: e.createdAt.toISOString(),
      }))
    },
  })
}
