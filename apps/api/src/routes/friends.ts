import { Prisma } from '@prisma/client'
import {
  blockPageSchema,
  blockRequestSchema,
  blockSchema,
  friendPageSchema,
  friendRequestListQuerySchema,
  friendRequestPageSchema,
  friendRequestSchema,
  friendSchema,
  idParamSchema,
  paginationQuerySchema,
  sendFriendRequestSchema,
  userIdParamSchema,
  userSearchQuerySchema,
  userSearchResponseSchema,
} from '@wato/contracts'
import { badRequest, conflict, notFound } from '../lib/errors.js'
import { pageArgs, toPage } from '../lib/pagination.js'
import type { AppContext, Router } from '../lib/router.js'
import { publicUserSelect, toPublicUser } from '../services/profile.js'
import { blockedUserIds, isBlockedEitherWay } from '../services/social.js'

const friendUserSelect = publicUserSelect

type FriendshipWithUsers = Prisma.FriendshipGetPayload<{
  include: { requester: { select: typeof friendUserSelect }; addressee: { select: typeof friendUserSelect } }
}>

const withUsers = {
  requester: { select: friendUserSelect },
  addressee: { select: friendUserSelect },
} as const

function toRequest(row: FriendshipWithUsers, me: string) {
  const outgoing = row.requesterId === me
  return {
    id: row.id,
    status: row.status === 'ACCEPTED' ? ('ACCEPTED' as const) : ('PENDING' as const),
    direction: outgoing ? ('OUTGOING' as const) : ('INCOMING' as const),
    user: toPublicUser(outgoing ? row.addressee : row.requester),
    createdAt: row.createdAt.toISOString(),
  }
}

async function findUserByUsername(ctx: AppContext, username: string) {
  return ctx.db.user.findFirst({
    where: { username: { equals: username, mode: 'insensitive' }, deletedAt: null, bannedAt: null },
    select: publicUserSelect,
  })
}

export function friendRoutes(r: Router) {
  r.route({
    method: 'GET',
    url: '/friends',
    summary: 'Your friends (paginated)',
    auth: 'adult',
    query: paginationQuerySchema,
    response: friendPageSchema,
    async handler({ ctx, user, query }) {
      const blocked = await blockedUserIds(ctx.db, user.id)
      const rows = await ctx.db.friendship.findMany({
        where: {
          status: 'ACCEPTED',
          OR: [{ requesterId: user.id }, { addresseeId: user.id }],
          requesterId: { notIn: blocked },
          addresseeId: { notIn: blocked },
          requester: { deletedAt: null, bannedAt: null },
          addressee: { deletedAt: null, bannedAt: null },
        },
        include: withUsers,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      })
      return toPage(rows, query.limit, (row) => ({
        friendshipId: row.id,
        user: toPublicUser(row.requesterId === user.id ? row.addressee : row.requester),
        since: row.updatedAt.toISOString(),
      }))
    },
  })

  r.route({
    method: 'GET',
    url: '/friends/search',
    summary: 'Search users by username prefix (excludes you, blocked and deleted users)',
    auth: 'adult',
    limits: [{ name: 'user-search-user', max: 60, windowSec: 60, by: 'user' }],
    query: userSearchQuerySchema,
    response: userSearchResponseSchema,
    async handler({ ctx, user, query }) {
      const q = query.q.toLowerCase()
      const blocked = await blockedUserIds(ctx.db, user.id)
      // `_` and `%` are LIKE wildcards in the database prefix match, so over-fetch and re-check in JS.
      const rows = await ctx.db.user.findMany({
        where: {
          username: { startsWith: q, mode: 'insensitive' },
          deletedAt: null, bannedAt: null,
          id: { notIn: [user.id, ...blocked] },
        },
        select: publicUserSelect,
        orderBy: { username: 'asc' },
        take: query.limit * 3,
      })
      const items = rows
        .filter((u) => u.username.toLowerCase().startsWith(q))
        .slice(0, query.limit)
        .map(toPublicUser)
      return { items }
    },
  })

  r.route({
    method: 'GET',
    url: '/friends/requests',
    summary: 'Pending friend requests (incoming or outgoing)',
    auth: 'adult',
    query: friendRequestListQuerySchema,
    response: friendRequestPageSchema,
    async handler({ ctx, user, query }) {
      const blocked = await blockedUserIds(ctx.db, user.id)
      const incoming = query.direction === 'incoming'
      const rows = await ctx.db.friendship.findMany({
        where: {
          status: 'PENDING',
          ...(incoming
            ? { addresseeId: user.id, requesterId: { notIn: blocked }, requester: { deletedAt: null, bannedAt: null } }
            : { requesterId: user.id, addresseeId: { notIn: blocked }, addressee: { deletedAt: null, bannedAt: null } }),
        },
        include: withUsers,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      })
      return toPage(rows, query.limit, (row) => toRequest(row, user.id))
    },
  })

  r.route({
    method: 'POST',
    url: '/friends/requests',
    summary: 'Send a friend request by username',
    auth: 'adult',
    limits: [
      { name: 'friend-request-user', max: 30, windowSec: 3600, by: 'user' },
      { name: 'friend-request-ip', max: 100, windowSec: 3600, by: 'ip' },
    ],
    body: sendFriendRequestSchema,
    response: friendRequestSchema,
    status: 201,
    async handler({ ctx, user, body }) {
      const target = await findUserByUsername(ctx, body.username)
      if (target?.id === user.id) throw badRequest('CANNOT_FRIEND_SELF', 'You cannot send a request to yourself')
      // Missing, deleted and blocked (either direction) are indistinguishable.
      if (!target || (await isBlockedEitherWay(ctx.db, user.id, target.id))) throw notFound('User not found')

      const existing = await ctx.db.friendship.findFirst({
        where: {
          OR: [
            { requesterId: user.id, addresseeId: target.id },
            { requesterId: target.id, addresseeId: user.id },
          ],
        },
        include: withUsers,
      })

      if (existing?.status === 'ACCEPTED') throw conflict('ALREADY_FRIENDS', 'You are already friends')
      if (existing?.requesterId === user.id) {
        // PENDING: idempotent. DECLINED: stays declined but looks pending, so a declined user cannot
        // tell and re-ask repeatedly.
        return { ...toRequest(existing, user.id), status: 'PENDING' as const }
      }
      if (existing && existing.status === 'PENDING') {
        // They already asked us: sending a request back is an acceptance (compare-and-set).
        const claimed = await ctx.db.friendship.updateMany({
          where: { id: existing.id, status: 'PENDING', addresseeId: user.id },
          data: { status: 'ACCEPTED' },
        })
        if (claimed.count !== 1) throw conflict('REQUEST_CHANGED', 'The request changed, try again')
        return { ...toRequest({ ...existing, status: 'ACCEPTED' }, user.id) }
      }

      try {
        const created = await ctx.db.$transaction(async (tx) => {
          // Reverse-direction DECLINED row (we declined them earlier): replace it.
          if (existing) await tx.friendship.delete({ where: { id: existing.id } })
          return tx.friendship.create({
            data: { requesterId: user.id, addresseeId: target.id },
            include: withUsers,
          })
        })
        return toRequest(created, user.id)
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && (err.code === 'P2002' || err.code === 'P2025')) {
          throw conflict('REQUEST_CHANGED', 'The request changed, try again')
        }
        throw err
      }
    },
  })

  r.route({
    method: 'POST',
    url: '/friends/requests/:id/accept',
    summary: 'Accept an incoming request',
    auth: 'adult',
    params: idParamSchema,
    response: friendSchema,
    async handler({ ctx, user, params }) {
      // Scoped to the addressee: a request that is not yours looks like it does not exist.
      const row = await ctx.db.friendship.findFirst({
        where: { id: params.id, addresseeId: user.id, status: 'PENDING', requester: { deletedAt: null, bannedAt: null } },
        include: withUsers,
      })
      if (!row || (await isBlockedEitherWay(ctx.db, user.id, row.requesterId))) throw notFound('Request not found')
      const claimed = await ctx.db.friendship.updateMany({
        where: { id: row.id, addresseeId: user.id, status: 'PENDING' },
        data: { status: 'ACCEPTED' },
      })
      if (claimed.count !== 1) throw notFound('Request not found')
      return { friendshipId: row.id, user: toPublicUser(row.requester), since: ctx.now().toISOString() }
    },
  })

  r.route({
    method: 'POST',
    url: '/friends/requests/:id/decline',
    summary: 'Decline an incoming request (the sender is not told)',
    auth: 'adult',
    params: idParamSchema,
    status: 204,
    async handler({ ctx, user, params }) {
      const res = await ctx.db.friendship.updateMany({
        where: { id: params.id, addresseeId: user.id, status: 'PENDING' },
        data: { status: 'DECLINED' },
      })
      if (res.count !== 1) throw notFound('Request not found')
    },
  })

  r.route({
    method: 'DELETE',
    url: '/friends/requests/:id',
    summary: 'Cancel a request you sent',
    auth: 'adult',
    params: idParamSchema,
    status: 204,
    async handler({ ctx, user, params }) {
      const res = await ctx.db.friendship.deleteMany({
        where: { id: params.id, requesterId: user.id, status: 'PENDING' },
      })
      if (res.count !== 1) throw notFound('Request not found')
    },
  })

  r.route({
    method: 'DELETE',
    url: '/friends/:id',
    summary: 'Remove a friend (by friendship id)',
    auth: 'adult',
    params: idParamSchema,
    status: 204,
    async handler({ ctx, user, params }) {
      const res = await ctx.db.friendship.deleteMany({
        where: {
          id: params.id,
          status: 'ACCEPTED',
          OR: [{ requesterId: user.id }, { addresseeId: user.id }],
        },
      })
      if (res.count !== 1) throw notFound('Friendship not found')
    },
  })
}

export function blockRoutes(r: Router) {
  r.route({
    method: 'GET',
    url: '/blocks',
    summary: 'Users you have blocked',
    auth: 'user',
    query: paginationQuerySchema,
    response: blockPageSchema,
    async handler({ ctx, user, query }) {
      const rows = await ctx.db.block.findMany({
        where: { blockerId: user.id, blocked: { deletedAt: null } },
        include: { blocked: { select: publicUserSelect } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      })
      return toPage(rows, query.limit, (b) => ({ user: toPublicUser(b.blocked), createdAt: b.createdAt.toISOString() }))
    },
  })

  r.route({
    method: 'POST',
    url: '/blocks',
    summary: 'Block a user (removes any friendship or pending request between you)',
    auth: 'user',
    limits: [{ name: 'block-user', max: 60, windowSec: 3600, by: 'user' }],
    body: blockRequestSchema,
    response: blockSchema,
    status: 201,
    async handler({ ctx, user, body }) {
      if (body.userId === user.id) throw badRequest('CANNOT_BLOCK_SELF', 'You cannot block yourself')
      const target = await ctx.db.user.findFirst({ where: { id: body.userId, deletedAt: null }, select: publicUserSelect })
      if (!target) throw notFound('User not found')

      const block = await ctx.db.$transaction(async (tx) => {
        await tx.friendship.deleteMany({
          where: {
            OR: [
              { requesterId: user.id, addresseeId: target.id },
              { requesterId: target.id, addresseeId: user.id },
            ],
          },
        })
        return tx.block.upsert({
          where: { blockerId_blockedId: { blockerId: user.id, blockedId: target.id } },
          create: { blockerId: user.id, blockedId: target.id },
          update: {},
        })
      })
      return { user: toPublicUser(target), createdAt: block.createdAt.toISOString() }
    },
  })

  r.route({
    method: 'DELETE',
    url: '/blocks/:userId',
    summary: 'Unblock a user (idempotent)',
    auth: 'user',
    params: userIdParamSchema,
    status: 204,
    async handler({ ctx, user, params }) {
      await ctx.db.block.deleteMany({ where: { blockerId: user.id, blockedId: params.userId } })
    },
  })
}
