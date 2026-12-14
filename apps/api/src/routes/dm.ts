import { Prisma } from '@prisma/client'
import {
  idParamSchema,
  messagePageSchema,
  messageSchema,
  openThreadRequestSchema,
  paginationQuerySchema,
  sendMessageRequestSchema,
  threadPageSchema,
  threadSchema,
  type Thread,
} from '@wato/contracts'
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js'
import { keysetAfter, toKeysetPage } from '../lib/pagination.js'
import type { AppContext, Router } from '../lib/router.js'
import { liveUser, loadThread, messageSelect, orderedPair, threadSelect, toMessage, unreadCount, viewThread, type ThreadView } from '../services/dm.js'
import { assertNotSuspended } from '../services/moderation.js'
import { toPublicUser } from '../services/profile.js'
import { raiseSystemReport } from '../services/reports.js'
import { areFriends, blockedUserIds, isBlockedEitherWay } from '../services/social.js'

async function toThread(ctx: AppContext, t: ThreadView): Promise<Thread> {
  const [last, unread] = await Promise.all([
    ctx.db.directMessage.findFirst({ where: { threadId: t.id, hiddenAt: null }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: messageSelect }),
    unreadCount(ctx.db, t.id, t.other.id, t.lastReadAt),
  ])
  return {
    id: t.id,
    other: toPublicUser(t.other),
    lastMessage: last ? toMessage(last) : null,
    unreadCount: unread,
    lastMessageAt: t.lastMessageAt.toISOString(),
  }
}

export function dmRoutes(r: Router) {
  r.route({
    method: 'POST',
    url: '/dm/threads',
    summary: 'Open (or fetch) your 1:1 thread with a friend. Strangers, blocked users and removed accounts are a 404',
    auth: 'adult',
    limits: [{ name: 'dm-open-user', max: 60, windowSec: 3600, by: 'user' }],
    body: openThreadRequestSchema,
    response: threadSchema,
    async handler({ ctx, user, body }) {
      if (body.userId === user.id) throw badRequest('INVALID_TARGET', 'You cannot message yourself')
      const [friends, blocked, exists] = await Promise.all([
        areFriends(ctx.db, user.id, body.userId),
        isBlockedEitherWay(ctx.db, user.id, body.userId),
        ctx.db.user.count({ where: { id: body.userId, ...liveUser } }),
      ])
      if (!friends || blocked || !exists) throw notFound()
      const [userAId, userBId] = orderedPair(user.id, body.userId)
      try {
        await ctx.db.dmThread.upsert({ where: { userAId_userBId: { userAId, userBId } }, create: { userAId, userBId }, update: {}, select: { id: true } })
      } catch (err) {
        // Two simultaneous opens: the loser just reads the winner's row.
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err
      }
      const row = await ctx.db.dmThread.findUniqueOrThrow({ where: { userAId_userBId: { userAId, userBId } }, select: { id: true } })
      return toThread(ctx, await loadThread(ctx, user, row.id))
    },
  })

  r.route({
    method: 'GET',
    url: '/dm/threads',
    summary: 'Your inbox: threads with messages, most recent first (blocked and removed people are hidden)',
    auth: 'adult',
    limits: [{ name: 'dm-read-user', max: 240, windowSec: 60, by: 'user' }],
    query: paginationQuerySchema,
    response: threadPageSchema,
    async handler({ ctx, user, query }) {
      const blocked = await blockedUserIds(ctx.db, user.id)
      const rows = await ctx.db.dmThread.findMany({
        where: {
          AND: [
            {
              OR: [
                { userAId: user.id, userBId: { notIn: blocked }, userB: liveUser },
                { userBId: user.id, userAId: { notIn: blocked }, userA: liveUser },
              ],
              messages: { some: { hiddenAt: null } },
            },
            keysetAfter('lastMessageAt', query.cursor),
          ],
        },
        orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
        select: threadSelect,
      })
      const page = toKeysetPage(rows, query.limit, (t) => t.lastMessageAt, (t) => viewThread(t, user.id))
      return { items: await Promise.all(page.items.map((t) => toThread(ctx, t))), nextCursor: page.nextCursor }
    },
  })

  r.route({
    method: 'GET',
    url: '/dm/threads/:id',
    summary: 'One of your threads (participants only)',
    auth: 'adult',
    limits: [{ name: 'dm-read-user', max: 240, windowSec: 60, by: 'user' }],
    params: idParamSchema,
    response: threadSchema,
    async handler({ ctx, user, params }) {
      return toThread(ctx, await loadThread(ctx, user, params.id))
    },
  })

  r.route({
    method: 'GET',
    url: '/dm/threads/:id/messages',
    summary: 'Messages in one of your threads, newest first (participants only; cursor paginated)',
    auth: 'adult',
    limits: [{ name: 'dm-read-user', max: 240, windowSec: 60, by: 'user' }],
    params: idParamSchema,
    query: paginationQuerySchema,
    response: messagePageSchema,
    async handler({ ctx, user, params, query }) {
      const thread = await loadThread(ctx, user, params.id)
      const rows = await ctx.db.directMessage.findMany({
        where: { AND: [{ threadId: thread.id, hiddenAt: null }, keysetAfter('createdAt', query.cursor)] },
        select: messageSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      })
      return toKeysetPage(rows, query.limit, (m) => m.createdAt, toMessage)
    },
  })

  r.route({
    method: 'POST',
    url: '/dm/threads/:id/messages',
    summary: 'Send a message (1 to 1000 characters, friends only, screened, delivered live)',
    auth: 'adult',
    limits: [
      { name: 'dm-send-user-min', max: 30, windowSec: 60, by: 'user' },
      { name: 'dm-send-user-hour', max: 600, windowSec: 3600, by: 'user' },
    ],
    params: idParamSchema,
    body: sendMessageRequestSchema,
    response: messageSchema,
    status: 201,
    async handler({ ctx, user, params, body, limit }) {
      assertNotSuspended(user, ctx.now())
      const thread = await loadThread(ctx, user, params.id)
      if (!(await areFriends(ctx.db, user.id, thread.other.id))) throw forbidden('NOT_FRIENDS', 'You can only message friends')
      await limit({ name: 'dm-send-thread', max: 20, windowSec: 60 }, `${user.id}:${thread.id}`)
      const screen = await ctx.screen.text.screenText({ kind: 'message', text: body.body })
      if (screen.verdict === 'BLOCK') throw new AppError(422, 'CONTENT_BLOCKED', 'This text is not allowed. Please reword it.')
      const message = await ctx.db.$transaction(async (tx) => {
        const row = await tx.directMessage.create({ data: { threadId: thread.id, senderId: user.id, body: body.body }, select: messageSelect })
        await tx.dmThread.update({
          where: { id: thread.id },
          data: { lastMessageAt: row.createdAt, ...(thread.mineIsA ? { userALastReadAt: row.createdAt } : { userBLastReadAt: row.createdAt }) },
        })
        return row
      })
      // Screening says "look at this": it is delivered, and held for a human via the report queue.
      if (screen.verdict === 'REVIEW') {
        await raiseSystemReport(ctx, { targetType: 'MESSAGE', targetId: message.id, ownerId: user.id, reason: 'OTHER', labels: screen.labels })
      }
      const out = toMessage(message)
      await ctx.realtime.publishMessage(out, [user.id, thread.other.id])
      return out
    },
  })

  r.route({
    method: 'POST',
    url: '/dm/threads/:id/read',
    summary: 'Mark a thread as read up to now',
    auth: 'adult',
    limits: [{ name: 'dm-read-mark-user', max: 240, windowSec: 60, by: 'user' }],
    params: idParamSchema,
    status: 204,
    async handler({ ctx, user, params }) {
      const thread = await loadThread(ctx, user, params.id)
      await ctx.db.dmThread.update({
        where: { id: thread.id },
        data: thread.mineIsA ? { userALastReadAt: ctx.now() } : { userBLastReadAt: ctx.now() },
      })
    },
  })
}
