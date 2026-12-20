import { Prisma, type SafetyReason, type SafetyTargetType } from '@prisma/client'
import { badRequest, conflict, notFound } from '../lib/errors.js'
import type { AppContext, AuthUser } from '../lib/router.js'
import { findViewableClip } from './clip-social.js'
import { loadVisibleDare, postedAttemptsWhere } from './dares.js'
import { audit, placeHold, resolveTarget, type TargetInfo } from './moderation.js'

/** Reasons that go to the front of the moderation queue (consent takedowns target under an hour). */
export const HIGH_PRIORITY_REASONS: SafetyReason[] = ['NON_CONSENT', 'SEXUAL']

/** A target the reporter may see. Anything else is a 404, so reports cannot probe for hidden content. */
async function reportableTarget(ctx: AppContext, user: AuthUser, type: SafetyTargetType, id: string): Promise<TargetInfo> {
  if (type === 'USER') {
    if (id === user.id) throw badRequest('INVALID_TARGET', 'You cannot report yourself')
    const target = await resolveTarget(ctx.db, 'USER', id).catch(() => null)
    // Reporting someone you blocked is fine; someone who blocked you is not visible to you at all.
    const blockedMe = await ctx.db.block.count({ where: { blockerId: id, blockedId: user.id } })
    if (!target || target.hidden || blockedMe > 0) throw notFound()
    return target
  }
  if (type === 'DARE') {
    const dare = await loadVisibleDare(ctx, user, id)
    if (dare.giverId === user.id) throw badRequest('INVALID_TARGET', 'You cannot report your own content')
    return { type, id, ownerId: dare.giverId, hidden: false }
  }
  if (type === 'COMMENT') {
    // Only comments the reporter can see: on a clip they may view, from someone who has not blocked them.
    const comment = await ctx.db.clipComment.findFirst({
      where: { id, hiddenAt: null, deletedAt: null, author: { deletedAt: null, bannedAt: null, blocksMade: { none: { blockedId: user.id } } } },
      select: { attemptId: true, authorId: true },
    })
    if (!comment || !(await findViewableClip(ctx.db, user.id, comment.attemptId))) throw notFound()
    if (comment.authorId === user.id) throw badRequest('INVALID_TARGET', 'You cannot report your own content')
    return { type, id, ownerId: comment.authorId, hidden: false }
  }
  if (type === 'MESSAGE') {
    // Only messages in a thread the reporter is part of. Reporting someone you blocked is fine.
    const message = await ctx.db.directMessage.findFirst({
      where: {
        id,
        hiddenAt: null,
        thread: { OR: [{ userAId: user.id }, { userBId: user.id }] },
        sender: { deletedAt: null, bannedAt: null, blocksMade: { none: { blockedId: user.id } } },
      },
      select: { senderId: true },
    })
    if (!message) throw notFound()
    if (message.senderId === user.id) throw badRequest('INVALID_TARGET', 'You cannot report your own content')
    return { type, id, ownerId: message.senderId, hidden: false }
  }
  const visible = await postedAttemptsWhere(ctx.db, user.id, { scope: 'public', ignoreMutes: true })
  const attempt = await ctx.db.dareAttempt.findFirst({ where: { AND: [visible, { id }] }, select: { userId: true } })
  if (!attempt) throw notFound()
  if (attempt.userId === user.id) throw badRequest('INVALID_TARGET', 'You cannot report your own content')
  return { type, id, ownerId: attempt.userId, hidden: false }
}

/** Hides a dare or clip once enough distinct people have reported it. Moderators review before anything permanent. */
async function maybeAutoHide(ctx: AppContext, type: SafetyTargetType, id: string): Promise<boolean> {
  if (type === 'USER') return false
  const open = await ctx.db.safetyReport.count({ where: { targetType: type, targetId: id, status: 'OPEN', reporterId: { not: null } } })
  if (open < ctx.env.REPORT_HIDE_THRESHOLD) return false
  // One automatic hold per target, however many further reports arrive.
  if ((await ctx.db.contentHold.count({ where: { targetType: type, targetId: id, source: 'AUTO_REPORTS', releasedAt: null } })) > 0) return false
  const hidden = await ctx.db.$transaction(async (tx) => {
    const changed = await placeHold(tx, type, id, 'AUTO_REPORTS', ctx.now())
    if (changed) await audit(tx, { actorId: null, action: 'AUTO_HIDE', targetType: type, targetId: id, meta: { reports: open } })
    return changed
  })
  return hidden
}

export async function createReport(
  ctx: AppContext,
  user: AuthUser,
  input: { targetType: SafetyTargetType; targetId: string; reason: SafetyReason; details?: string },
) {
  const target = await reportableTarget(ctx, user, input.targetType, input.targetId)
  try {
    const report = await ctx.db.safetyReport.create({
      data: {
        reporterId: user.id,
        targetType: input.targetType,
        targetId: input.targetId,
        ownerId: target.ownerId,
        reason: input.reason,
        details: input.details || null,
      },
      select: { id: true, createdAt: true },
    })
    await maybeAutoHide(ctx, input.targetType, input.targetId)
    return report
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw conflict('ALREADY_REPORTED', 'You already reported this')
    }
    throw err
  }
}

/** Report raised by pre-post screening: no reporter, always high priority for review. */
export async function raiseSystemReport(
  ctx: AppContext,
  input: { targetType: 'DARE' | 'CLIP' | 'COMMENT' | 'MESSAGE'; targetId: string; ownerId: string; reason: SafetyReason; labels: string[] },
) {
  const existing = await ctx.db.safetyReport.count({
    where: { reporterId: null, targetType: input.targetType, targetId: input.targetId, status: 'OPEN' },
  })
  if (existing > 0) return
  await ctx.db.safetyReport.create({
    data: {
      targetType: input.targetType,
      targetId: input.targetId,
      ownerId: input.ownerId,
      reason: input.reason,
      details: `screening: ${input.labels.join(',')}`.slice(0, 500),
    },
  })
}
