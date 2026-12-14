import type { Prisma } from '@prisma/client'
import {
  createDareRequestSchema,
  dareListQuerySchema,
  darePageSchema,
  dareSchema,
  dareTemplateListSchema,
  dareTemplateQuerySchema,
  idParamSchema,
} from '@wato/contracts'
import { AppError, badRequest, conflict, notFound } from '../lib/errors.js'
import { keysetAfter, toKeysetPage } from '../lib/pagination.js'
import type { Router } from '../lib/router.js'
import { evaluateDarePolicy } from '../services/dare-policy.js'
import { assertNotSuspended } from '../services/moderation.js'
import { raiseSystemReport } from '../services/reports.js'
import { findTemplate, listTemplates } from '../services/dare-templates.js'
import { assertCanRespond, dareSelect, isActiveMember, loadVisibleDare, toDare } from '../services/dares.js'
import { areFriends, blockedUserIds, isBlockedEitherWay, mutedUserIds } from '../services/social.js'

const HOUR_MS = 3_600_000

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
    summary: 'Dare a friend or a group (template or custom text; the dare policy is enforced)',
    auth: 'adult',
    limits: [
      { name: 'dare-create-user', max: 30, windowSec: 3600, by: 'user' },
      { name: 'dare-create-ip', max: 120, windowSec: 3600, by: 'ip' },
    ],
    body: createDareRequestSchema,
    response: dareSchema,
    status: 201,
    async handler({ ctx, user, body, limit }) {
      assertNotSuspended(user, ctx.now())
      const { target } = body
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

      if (target.type === 'USER') {
        // Strangers, non-friends, blocked and deleted users all look the same: 404.
        if (target.userId === user.id) throw badRequest('INVALID_TARGET', 'You cannot dare yourself')
        const [friends, blocked, exists] = await Promise.all([
          areFriends(ctx.db, user.id, target.userId),
          isBlockedEitherWay(ctx.db, user.id, target.userId),
          ctx.db.user.count({ where: { id: target.userId, deletedAt: null, bannedAt: null } }),
        ])
        if (!friends || blocked || !exists) throw notFound()
        await limit({ name: 'dare-create-target', max: 5, windowSec: 3600 }, `${user.id}:${target.userId}`)
      } else {
        if (!(await isActiveMember(ctx.db, target.groupId, user.id))) throw notFound()
        await limit({ name: 'dare-create-group', max: 10, windowSec: 3600 }, `${user.id}:${target.groupId}`)
      }

      const now = ctx.now()
      const dare = await ctx.db.dare.create({
        data: {
          giverId: user.id,
          ...(target.type === 'USER' ? { targetUserId: target.userId } : { groupId: target.groupId }),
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
      return toDare(dare, user.id, now)
    },
  })

  r.route({
    method: 'GET',
    url: '/dares',
    summary: 'Dares you received (direct and in your groups) or sent (paginated)',
    auth: 'adult',
    query: dareListQuerySchema,
    response: darePageSchema,
    async handler({ ctx, user, query }) {
      const now = ctx.now()
      const blocked = await blockedUserIds(ctx.db, user.id)
      const muted = await mutedUserIds(ctx.db, user.id)
      const and: Prisma.DareWhereInput[] = []
      if (query.role === 'sent') {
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
        if (query.role === 'received') and.push({ responses: { none: { userId: user.id, response: 'DECLINED' } } })
      }
      const rows = await ctx.db.dare.findMany({
        where: { AND: [...and, keysetAfter('createdAt', query.cursor)], hiddenAt: null, giver: { deletedAt: null, bannedAt: null } },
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
    summary: 'One dare (giver, target or group member; 404 otherwise or if blocked)',
    auth: 'adult',
    params: idParamSchema,
    response: dareSchema,
    async handler({ ctx, user, params }) {
      return toDare(await loadVisibleDare(ctx, user, params.id), user.id, ctx.now())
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
