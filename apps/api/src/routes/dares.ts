import type { Prisma } from '@prisma/client'
import {
  createDareRequestSchema,
  dareListQuerySchema,
  darePageSchema,
  dareSchema,
  dareTemplateListSchema,
  dareTemplateQuerySchema,
  dareAttemptsQuerySchema,
  feedPageSchema,
  idParamSchema,
} from '@wato/contracts'
import { AppError, badRequest, conflict, notFound } from '../lib/errors.js'
import { keysetAfter, toKeysetPage } from '../lib/pagination.js'
import type { Router } from '../lib/router.js'
import { evaluateDarePolicy } from '../services/dare-policy.js'
import { assertNotSuspended } from '../services/moderation.js'
import { raiseSystemReport } from '../services/reports.js'
import { findTemplate, listTemplates } from '../services/dare-templates.js'
import { assertCanRespond, attemptSelect, dareSelect, isActiveMember, loadVisibleDare, notifyInvitees, postedAttemptsWhere, toAttempt, toDare } from '../services/dares.js'
import { areFriends, blockedUserIds, isBlockedEitherWay, mutedUserIds } from '../services/social.js'

const HOUR_MS = 3_600_000
const TRENDING_WINDOW = 200

export function dareRoutes(r: Router) {
  r.route({
    method: 'GET',
    url: '/dares/templates',
    summary: 'Dare template library (optionally by category)',
    auth: 'adult',
    query: dareTemplateQuerySchema,
    response: dareTemplateListSchema,
    async handler({ query }) {
      return { items: listTemplates(query.category) }
    },
  })

  r.route({
    method: 'POST',
    url: '/dares',
    summary: 'Post an open challenge (template or custom text; the dare policy is enforced). Optionally invite a friend or group',
    auth: 'adult',
    limits: [
      { name: 'dare-create-user', max: 30, windowSec: 3600, by: 'user' },
      { name: 'dare-create-ip', max: 120, windowSec: 3600, by: 'ip' },
    ],
    body: createDareRequestSchema,
    response: dareSchema,
    status: 201,
    async handler({ ctx, req, user, body, limit }) {
      assertNotSuspended(user, ctx.now())
      const { invite } = body
      const content =
        'templateId' in body
          ? (findTemplate(body.templateId) ?? (() => { throw badRequest('UNKNOWN_TEMPLATE', 'Unknown template') })())
          : body

      const policy = evaluateDarePolicy(content)
      if (!policy.allowed) {
        throw new AppError(
          422,
          'DARE_POLICY_VIOLATION',
          'This dare is not allowed. Dares cannot involve illegal acts, danger, sexual content, hazing, alcohol or drugs, or people who have not agreed to take part.',
          policy.violations.map((v) => ({ path: 'content', message: v })),
        )
      }

      const screen = await ctx.screen.text.screenText({ kind: 'dare', text: `${content.title}
${content.description}` })
      if (screen.verdict === 'BLOCK') {
        throw new AppError(422, 'CONTENT_BLOCKED', 'This text is not allowed. Please reword it.')
      }

      if (invite?.type === 'USER') {
        // Strangers, non-friends, blocked and deleted users all look the same: 404.
        if (invite.userId === user.id) throw badRequest('INVALID_TARGET', 'You cannot invite yourself')
        const [friends, blocked, exists] = await Promise.all([
          areFriends(ctx.db, user.id, invite.userId),
          isBlockedEitherWay(ctx.db, user.id, invite.userId),
          ctx.db.user.count({ where: { id: invite.userId, deletedAt: null, bannedAt: null } }),
        ])
        if (!friends || blocked || !exists) throw notFound()
        await limit({ name: 'dare-create-target', max: 5, windowSec: 3600 }, `${user.id}:${invite.userId}`)
      } else if (invite) {
        if (!(await isActiveMember(ctx.db, invite.groupId, user.id))) throw notFound()
        await limit({ name: 'dare-create-group', max: 10, windowSec: 3600 }, `${user.id}:${invite.groupId}`)
      }

      const now = ctx.now()
      const dare = await ctx.db.dare.create({
        data: {
          giverId: user.id,
          ...(invite?.type === 'USER' ? { targetUserId: invite.userId } : invite ? { groupId: invite.groupId } : {}),
          templateId: 'templateId' in body ? body.templateId : null,
          title: content.title,
          description: content.description,
          category: content.category,
          expiresAt: new Date(now.getTime() + body.expiresInHours * HOUR_MS),
        },
        select: dareSelect(user.id),
      })
      // Screening says "look at this": it is posted, and held for a human via the report queue.
      if (screen.verdict === 'REVIEW') {
        await raiseSystemReport(ctx, { targetType: 'DARE', targetId: dare.id, ownerId: user.id, reason: 'OTHER', labels: screen.labels })
      }
      // Best effort: the challenge exists either way, so a notification failure must not turn into a 500 and a duplicate on retry.
      await notifyInvitees(ctx.db, dare, user.id).catch((err: unknown) => req.log.warn({ err }, 'invite notification failed'))
      return toDare(dare, user.id, now)
    },
  })

  r.route({
    method: 'GET',
    url: '/dares',
    summary: 'Challenges you were invited to, gave, or all open ones (paginated; sort=trending ranks by clip count)',
    auth: 'adult',
    query: dareListQuerySchema,
    response: darePageSchema,
    async handler({ ctx, user, query }) {
      const now = ctx.now()
      const blocked = await blockedUserIds(ctx.db, user.id)
      const muted = await mutedUserIds(ctx.db, user.id)
      const and: Prisma.DareWhereInput[] = []
      if (query.role === 'open') {
        and.push({ giverId: { notIn: [...blocked, ...muted] } }, { OR: [{ targetUserId: null }, { targetUserId: { notIn: blocked } }] })
      } else if (query.role === 'sent') {
        and.push({ giverId: user.id }, { OR: [{ targetUserId: null }, { targetUserId: { notIn: blocked } }] })
      } else {
        and.push(
          { giverId: { notIn: [user.id, ...blocked, ...muted] } },
          {
            OR: [
              { targetUserId: user.id },
              { group: { members: { some: { userId: user.id, status: 'ACTIVE' } } } },
            ],
          },
        )
      }
      if (query.state === 'active') {
        and.push({ status: 'OPEN', expiresAt: { gt: now } })
        if (query.role !== 'sent') and.push({ responses: { none: { userId: user.id, response: 'DECLINED' } } })
      }
      const visible = { hiddenAt: null, giver: { deletedAt: null, bannedAt: null } }
      if (query.sort === 'trending') {
        // Ranked in memory over a bounded window of the newest candidates; the cursor is an offset into that ranking.
        const offset = query.cursor === undefined ? 0 : Number(query.cursor)
        if (!Number.isInteger(offset) || offset < 0) throw badRequest('INVALID_CURSOR', 'Invalid cursor')
        const candidates = await ctx.db.dare.findMany({
          where: { AND: and, ...visible },
          select: dareSelect(user.id),
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: TRENDING_WINDOW,
        })
        const ranked = candidates.sort((a, b) => b._count.attempts - a._count.attempts) // stable: ties stay newest first
        const items = ranked.slice(offset, offset + query.limit).map((row) => toDare(row, user.id, now))
        return { items, nextCursor: offset + query.limit < ranked.length ? String(offset + query.limit) : null }
      }
      const rows = await ctx.db.dare.findMany({
        where: { AND: [...and, keysetAfter('createdAt', query.cursor)], ...visible },
        select: dareSelect(user.id),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      })
      return toKeysetPage(rows, query.limit, (row) => row.createdAt, (row) => toDare(row, user.id, now))
    },
  })

  r.route({
    method: 'GET',
    url: '/dares/:id',
    summary: 'One challenge (any eligible user; 404 if missing, hidden or blocked)',
    auth: 'adult',
    params: idParamSchema,
    response: dareSchema,
    async handler({ ctx, user, params }) {
      return toDare(await loadVisibleDare(ctx, user, params.id), user.id, ctx.now())
    },
  })

  r.route({
    method: 'GET',
    url: '/dares/:id/attempts',
    summary: 'Posted clips on a challenge, newest first (block-aware, cursor paginated)',
    auth: 'adult',
    query: dareAttemptsQuerySchema,
    params: idParamSchema,
    response: feedPageSchema,
    async handler({ ctx, user, params, query }) {
      const dare = await loadVisibleDare(ctx, user, params.id)
      const where = await postedAttemptsWhere(ctx.db, user.id, { scope: 'public' })
      const rows = await ctx.db.dareAttempt.findMany({
        where: { AND: [where, { dareId: dare.id }, keysetAfter('postedAt', query.cursor)] },
        select: attemptSelect,
        orderBy: [{ postedAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      })
      const page = toKeysetPage(rows, query.limit, (row) => row.postedAt ?? row.createdAt, (row) => row)
      return { items: await Promise.all(page.items.map((row) => toAttempt(ctx, row))), nextCursor: page.nextCursor }
    },
  })

  r.route({
    method: 'POST',
    url: '/dares/:id/accept',
    summary: 'Accept a dare sent to you (private; nobody is notified of declines)',
    auth: 'adult',
    limits: [{ name: 'dare-respond-user', max: 120, windowSec: 3600, by: 'user' }],
    params: idParamSchema,
    response: dareSchema,
    async handler({ ctx, user, params }) {
      const dare = await loadVisibleDare(ctx, user, params.id)
      await assertCanRespond(ctx, user.id, dare)
      await ctx.db.dareResponse.upsert({
        where: { dareId_userId: { dareId: dare.id, userId: user.id } },
        create: { dareId: dare.id, userId: user.id, response: 'ACCEPTED' },
        update: { response: 'ACCEPTED', respondedAt: ctx.now() },
      })
      const fresh = await ctx.db.dare.findUniqueOrThrow({ where: { id: dare.id }, select: dareSelect(user.id) })
      return toDare(fresh, user.id, ctx.now())
    },
  })

  r.route({
    method: 'POST',
    url: '/dares/:id/decline',
    summary: 'Decline a dare sent to you. No public penalty: not shown in feeds, groups or points',
    auth: 'adult',
    limits: [{ name: 'dare-respond-user', max: 120, windowSec: 3600, by: 'user' }],
    params: idParamSchema,
    status: 204,
    async handler({ ctx, user, params }) {
      const dare = await loadVisibleDare(ctx, user, params.id)
      await assertCanRespond(ctx, user.id, dare)
      const live = await ctx.db.dareAttempt.count({
        where: { dareId: dare.id, userId: user.id, status: { notIn: ['FAILED'] } },
      })
      if (live > 0) throw conflict('ALREADY_ATTEMPTED', 'You already started this dare')
      await ctx.db.dareResponse.upsert({
        where: { dareId_userId: { dareId: dare.id, userId: user.id } },
        create: { dareId: dare.id, userId: user.id, response: 'DECLINED' },
        update: { response: 'DECLINED', respondedAt: ctx.now() },
      })
    },
  })

  r.route({
    method: 'DELETE',
    url: '/dares/:id',
    summary: 'Cancel a dare you gave (while it is open)',
    auth: 'adult',
    params: idParamSchema,
    status: 204,
    async handler({ ctx, user, params }) {
      const { count } = await ctx.db.dare.updateMany({
        where: { id: params.id, giverId: user.id, status: 'OPEN' },
        data: { status: 'CANCELED' },
      })
      if (count === 0) throw notFound()
    },
  })
}
