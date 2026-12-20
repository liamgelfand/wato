import type { Prisma } from '@prisma/client'
import type { Comment, ReactionSummary } from '@wato/contracts'
import type { Db } from '../lib/db.js'
import { notFound } from '../lib/errors.js'
import type { AppContext, AuthUser } from '../lib/router.js'
import { postedAttemptsWhere } from './dares.js'
import { publicUserSelect, toPublicUser } from './profile.js'
import { blockedUserIds, mutedUserIds } from './social.js'

/** A posted clip the viewer may see: the same audience, block and hold rules as the feed. Anything else is null. */
export async function findViewableClip(db: Db, viewerId: string, attemptId: string): Promise<{ id: string; ownerId: string } | null> {
  const visible = await postedAttemptsWhere(db, viewerId, { scope: 'public', ignoreMutes: true })
  const row = await db.dareAttempt.findFirst({ where: { AND: [visible, { id: attemptId }] }, select: { id: true, userId: true } })
  return row ? { id: row.id, ownerId: row.userId } : null
}

/** Missing, hidden, blocked and not-yours-to-see all look the same: 404. */
export async function loadViewableClip(ctx: AppContext, user: AuthUser, attemptId: string) {
  const clip = await findViewableClip(ctx.db, user.id, attemptId)
  if (!clip) throw notFound()
  return clip
}

/** Counts exclude reactions from people the viewer has a block with (either direction) and from removed accounts. */
export async function reactionSummary(db: Db, viewerId: string, attemptId: string): Promise<ReactionSummary> {
  const blocked = await blockedUserIds(db, viewerId)
  const [groups, mine] = await Promise.all([
    db.clipReaction.groupBy({
      by: ['type'],
      where: { attemptId, userId: { notIn: blocked }, user: { deletedAt: null, bannedAt: null } },
      _count: { _all: true },
    }),
    db.clipReaction.findUnique({ where: { attemptId_userId: { attemptId, userId: viewerId } }, select: { type: true } }),
  ])
  const counts = { FIRE: 0, DEAD: 0, WOW: 0, W: 0 }
  for (const g of groups) counts[g.type] = g._count._all
  return { counts, mine: mine?.type ?? null }
}

export const commentSelect = {
  id: true,
  attemptId: true,
  body: true,
  createdAt: true,
  author: { select: publicUserSelect },
} satisfies Prisma.ClipCommentSelect

export type CommentRow = Prisma.ClipCommentGetPayload<{ select: typeof commentSelect }>

export const toComment = (row: CommentRow): Comment => ({
  id: row.id,
  attemptId: row.attemptId,
  author: toPublicUser(row.author),
  body: row.body,
  createdAt: row.createdAt.toISOString(),
})

/** Comments the viewer sees: not removed, not held, and not from blocked or muted people. */
export async function visibleCommentsWhere(db: Db, viewerId: string, attemptId: string): Promise<Prisma.ClipCommentWhereInput> {
  const [blocked, muted] = await Promise.all([blockedUserIds(db, viewerId), mutedUserIds(db, viewerId)])
  return {
    attemptId,
    hiddenAt: null,
    deletedAt: null,
    authorId: { notIn: [...blocked, ...muted] },
    author: { deletedAt: null, bannedAt: null },
  }
}
