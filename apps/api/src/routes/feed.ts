import { feedPageSchema, feedQuerySchema } from '@wato/contracts'
import { notFound } from '../lib/errors.js'
import { keysetAfter, toKeysetPage } from '../lib/pagination.js'
import type { Router } from '../lib/router.js'
import { activeGroupIds, attemptSelect, postedAttemptsWhere, toAttempt } from '../services/dares.js'

export function feedRoutes(r: Router) {
  r.route({
    method: 'GET',
    url: '/feed',
    summary: 'Posted clips from friends and your groups, newest first (block-aware, cursor paginated)',
    auth: 'adult',
    limits: [{ name: 'feed-user', max: 240, windowSec: 60, by: 'user' }],
    query: feedQuerySchema,
    response: feedPageSchema,
    async handler({ ctx, user, query }) {
      if (query.groupId && !(await activeGroupIds(ctx.db, user.id)).includes(query.groupId)) throw notFound()
      const scope = query.groupId ? 'groups' : query.scope
      const where = await postedAttemptsWhere(ctx.db, user.id, { scope, groupId: query.groupId })
      const rows = await ctx.db.dareAttempt.findMany({
        where: { AND: [where, keysetAfter('postedAt', query.cursor)] },
        select: attemptSelect,
        orderBy: [{ postedAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      })
      const page = toKeysetPage(rows, query.limit, (row) => row.postedAt ?? row.createdAt, (row) => row)
      return { items: await Promise.all(page.items.map((row) => toAttempt(ctx, row))), nextCursor: page.nextCursor }
    },
  })
}
