import {
  commentListQuerySchema,
  commentPageSchema,
  commentSchema,
  createCommentRequestSchema,
  idParamSchema,
  reactionSummarySchema,
  setReactionRequestSchema,
} from '@wato/contracts'
import { AppError, notFound } from '../lib/errors.js'
import { keysetAfter, toKeysetPage } from '../lib/pagination.js'
import type { Router } from '../lib/router.js'
import { commentSelect, loadViewableClip, reactionSummary, toComment, visibleCommentsWhere } from '../services/clip-social.js'
import { assertNotSuspended } from '../services/moderation.js'
import { raiseSystemReport } from '../services/reports.js'

export function clipSocialRoutes(r: Router) {
  r.route({
    method: 'GET',
    url: '/attempts/:id/reactions',
    summary: 'Reaction counts on a clip you can see, and your own reaction',
    auth: 'adult',
    limits: [{ name: 'reaction-read-user', max: 240, windowSec: 60, by: 'user' }],
    params: idParamSchema,
    response: reactionSummarySchema,
    async handler({ ctx, user, params }) {
      const clip = await loadViewableClip(ctx, user, params.id)
      return reactionSummary(ctx.db, user.id, clip.id)
    },
  })

  r.route({
    method: 'PUT',
    url: '/attempts/:id/reaction',
    summary: 'React to a clip (one reaction per person; sending another replaces it). There is no downvote',
    auth: 'adult',
    limits: [
      { name: 'reaction-user-min', max: 60, windowSec: 60, by: 'user' },
      { name: 'reaction-user-hour', max: 600, windowSec: 3600, by: 'user' },
    ],
    params: idParamSchema,
    body: setReactionRequestSchema,
    response: reactionSummarySchema,
    async handler({ ctx, user, params, body, limit }) {
      assertNotSuspended(user, ctx.now())
      const clip = await loadViewableClip(ctx, user, params.id)
      await limit({ name: 'reaction-clip', max: 20, windowSec: 60 }, `${user.id}:${clip.id}`)
      const existing = await ctx.db.clipReaction.findUnique({ where: { attemptId_userId: { attemptId: clip.id, userId: user.id } }, select: { type: true } })
      if (existing?.type !== body.type) {
        await ctx.db.clipReaction.upsert({
          where: { attemptId_userId: { attemptId: clip.id, userId: user.id } },
          create: { attemptId: clip.id, userId: user.id, type: body.type },
          update: { type: body.type },
        })
        await ctx.realtime.publishReaction(clip.id, user.id, body.type)
      }
      return reactionSummary(ctx.db, user.id, clip.id)
    },
  })

  r.route({
    method: 'DELETE',
    url: '/attempts/:id/reaction',
    summary: 'Remove your reaction from a clip (idempotent)',
    auth: 'adult',
    limits: [{ name: 'reaction-user-min', max: 60, windowSec: 60, by: 'user' }],
    params: idParamSchema,
    response: reactionSummarySchema,
    async handler({ ctx, user, params }) {
      const clip = await loadViewableClip(ctx, user, params.id)
      const { count } = await ctx.db.clipReaction.deleteMany({ where: { attemptId: clip.id, userId: user.id } })
      if (count > 0) await ctx.realtime.publishReaction(clip.id, user.id, null)
      return reactionSummary(ctx.db, user.id, clip.id)
    },
  })

  r.route({
    method: 'GET',
    url: '/attempts/:id/comments',
    summary: 'Comments on a clip you can see, newest first (hides blocked and muted people; cursor paginated)',
    auth: 'adult',
    limits: [{ name: 'comment-read-user', max: 240, windowSec: 60, by: 'user' }],
    params: idParamSchema,
    query: commentListQuerySchema,
    response: commentPageSchema,
    async handler({ ctx, user, params, query }) {
      const clip = await loadViewableClip(ctx, user, params.id)
      const where = await visibleCommentsWhere(ctx.db, user.id, clip.id)
      const rows = await ctx.db.clipComment.findMany({
        where: { AND: [where, keysetAfter('createdAt', query.cursor)] },
        select: commentSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      })
      return toKeysetPage(rows, query.limit, (c) => c.createdAt, toComment)
    },
  })

  r.route({
    method: 'POST',
    url: '/attempts/:id/comments',
    summary: 'Comment on a clip you can see (1 to 280 characters, screened, delivered live to people watching)',
    auth: 'adult',
    limits: [
      { name: 'comment-user-min', max: 10, windowSec: 60, by: 'user' },
      { name: 'comment-user-hour', max: 120, windowSec: 3600, by: 'user' },
    ],
    params: idParamSchema,
    body: createCommentRequestSchema,
    response: commentSchema,
    status: 201,
    async handler({ ctx, user, params, body, limit }) {
      assertNotSuspended(user, ctx.now())
      const clip = await loadViewableClip(ctx, user, params.id)
      await limit({ name: 'comment-clip', max: 8, windowSec: 60 }, `${user.id}:${clip.id}`)
      const screen = await ctx.screen.text.screenText({ kind: 'comment', text: body.body })
      if (screen.verdict === 'BLOCK') throw new AppError(422, 'CONTENT_BLOCKED', 'This text is not allowed. Please reword it.')
      const row = await ctx.db.clipComment.create({ data: { attemptId: clip.id, authorId: user.id, body: body.body }, select: commentSelect })
      // Screening says "look at this": it is posted, and held for a human via the report queue.
      if (screen.verdict === 'REVIEW') {
        await raiseSystemReport(ctx, { targetType: 'COMMENT', targetId: row.id, ownerId: user.id, reason: 'OTHER', labels: screen.labels })
      }
      const comment = toComment(row)
      await ctx.realtime.publishComment(comment, user.id)
      return comment
    },
  })

  r.route({
    method: 'DELETE',
    url: '/comments/:id',
    summary: 'Delete a comment you wrote, or any comment on your own clip',
    auth: 'adult',
    limits: [{ name: 'comment-delete-user', max: 60, windowSec: 3600, by: 'user' }],
    params: idParamSchema,
    status: 204,
    async handler({ ctx, user, params }) {
      const comment = await ctx.db.clipComment.findFirst({
        where: { id: params.id, deletedAt: null, OR: [{ authorId: user.id }, { attempt: { userId: user.id } }] },
        select: { id: true, attemptId: true, authorId: true },
      })
      if (!comment) throw notFound()
      const { count } = await ctx.db.clipComment.updateMany({ where: { id: comment.id, deletedAt: null }, data: { deletedAt: ctx.now() } })
      if (count === 0) throw notFound()
      await ctx.realtime.publishCommentRemoved(comment.attemptId, comment.id, comment.authorId)
    },
  })
}
