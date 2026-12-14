import type { Prisma, SafetyReason, SafetyTargetType } from '@prisma/client'
import type { Db } from '../lib/db.js'
import { forbidden, notFound } from '../lib/errors.js'
import type { AppContext, AuthUser } from '../lib/router.js'

export const STRIKE_TTL_DAYS = 180
export const SUSPENSION_DAYS = 7
/** Audit note on a ban caused by the strike ladder, so an overturned strike can lift exactly that ban. */
export const STRIKE_BAN_NOTE = 'strike limit reached'
const DAY_MS = 86_400_000

type Tx = Prisma.TransactionClient | Db

export type Escalation = 'WARN' | 'SUSPEND' | 'BAN'

/** First strike warns, the second suspends for a week, the third bans. */
export function escalationFor(activeStrikes: number): Escalation {
  return activeStrikes >= 3 ? 'BAN' : activeStrikes === 2 ? 'SUSPEND' : 'WARN'
}

export async function audit(
  db: Tx,
  entry: { actorId: string | null; action: string; targetType: string; targetId: string; meta?: Prisma.InputJsonObject },
) {
  await db.auditLog.create({ data: { ...entry, meta: entry.meta ?? undefined } })
}

export function assertNotSuspended(user: Pick<AuthUser, 'suspendedUntil'>, now: Date) {
  if (user.suspendedUntil && user.suspendedUntil > now) {
    throw forbidden('ACCOUNT_SUSPENDED', `Your account is suspended until ${user.suspendedUntil.toISOString()}`)
  }
}

export interface TargetInfo {
  type: SafetyTargetType
  id: string
  ownerId: string
  hidden: boolean
}

/** Resolves a report/takedown target regardless of visibility (moderator view). */
export async function resolveTarget(db: Tx, type: SafetyTargetType, id: string): Promise<TargetInfo> {
  if (type === 'USER') {
    const u = await db.user.findFirst({ where: { id, deletedAt: null }, select: { id: true, bannedAt: true } })
    if (!u) throw notFound()
    return { type, id, ownerId: u.id, hidden: u.bannedAt !== null }
  }
  if (type === 'DARE') {
    const d = await db.dare.findUnique({ where: { id }, select: { giverId: true, hiddenAt: true } })
    if (!d) throw notFound()
    return { type, id, ownerId: d.giverId, hidden: d.hiddenAt !== null }
  }
  if (type === 'COMMENT') {
    const c = await db.clipComment.findUnique({ where: { id }, select: { authorId: true, hiddenAt: true } })
    if (!c) throw notFound()
    return { type, id, ownerId: c.authorId, hidden: c.hiddenAt !== null }
  }
  if (type === 'MESSAGE') {
    const m = await db.directMessage.findUnique({ where: { id }, select: { senderId: true, hiddenAt: true } })
    if (!m) throw notFound()
    return { type, id, ownerId: m.senderId, hidden: m.hiddenAt !== null }
  }
  const a = await db.dareAttempt.findUnique({ where: { id }, select: { userId: true, hiddenAt: true } })
  if (!a) throw notFound()
  return { type, id, ownerId: a.userId, hidden: a.hiddenAt !== null }
}

export type HideType = 'DARE' | 'CLIP' | 'COMMENT' | 'MESSAGE'
export const isHideType = (type: SafetyTargetType | null | undefined): type is HideType => !!type && type !== 'USER'

/** Sets or clears `hiddenAt` on the target row. Returns whether a row changed. */
async function setHidden(db: Tx, type: HideType, id: string, hiddenAt: Date | null): Promise<boolean> {
  const where = { id, hiddenAt: hiddenAt ? null : { not: null } }
  const data = { hiddenAt }
  const res =
    type === 'DARE'
      ? await db.dare.updateMany({ where, data })
      : type === 'COMMENT'
        ? await db.clipComment.updateMany({ where, data })
        : type === 'MESSAGE'
          ? await db.directMessage.updateMany({ where, data })
          : await db.dareAttempt.updateMany({ where, data })
  return res.count === 1
}
type HoldSource = 'AUTO_REPORTS' | 'MODERATOR' | 'STRIKE' | 'SCREENING'

/** Attempt ids a hide of this target affects (a hidden dare hides all of its clips). */
async function affectedAttemptIds(db: Tx, type: HideType, id: string): Promise<string[]> {
  if (type === 'CLIP') return [id]
  if (type !== 'DARE') return []
  return (await db.dareAttempt.findMany({ where: { dareId: id }, select: { id: true } })).map((a) => a.id)
}

/**
 * Hides a dare or clip for one reason. Content stays hidden while any hold is active. Any jury case on
 * the content is voided (NO_QUORUM: no outcome, no reputation effect) so it resolves cleanly.
 * Returns false when the content was already hidden (the new hold is still recorded).
 */
export async function placeHold(
  db: Tx,
  type: HideType,
  id: string,
  source: HoldSource,
  now: Date,
  strikeId?: string,
): Promise<boolean> {
  await db.contentHold.create({ data: { targetType: type, targetId: id, source, strikeId } })
  const changed = await setHidden(db, type, id, now)
  const attemptIds = await affectedAttemptIds(db, type, id)
  const voided = attemptIds.length
    ? await db.juryCase.updateMany({ where: { status: 'OPEN', attemptId: { in: attemptIds } }, data: { status: 'NO_QUORUM', closedAt: now } })
    : { count: 0 }
  if (voided.count > 0) {
    await audit(db, { actorId: null, action: 'JURY_VOID', targetType: type, targetId: id, meta: { cases: voided.count } })
  }
  return changed
}

/**
 * Releases holds (all of them, or only those matching `only`) and clears `hiddenAt` once none are active.
 * Returns true when the content is visible again.
 */
export async function releaseHolds(
  db: Tx,
  type: HideType,
  id: string,
  now: Date,
  only?: { sources?: HoldSource[]; strikeId?: string },
): Promise<boolean> {
  await db.contentHold.updateMany({
    where: {
      targetType: type,
      targetId: id,
      releasedAt: null,
      ...(only?.sources && { source: { in: only.sources } }),
      ...(only?.strikeId && { strikeId: only.strikeId }),
    },
    data: { releasedAt: now },
  })
  if ((await db.contentHold.count({ where: { targetType: type, targetId: id, releasedAt: null } })) > 0) return false
  return setHidden(db, type, id, null)
}

export interface StrikeOutcome {
  strikeId: string
  escalation: Escalation
  suspendedUntil: Date | null
  banned: boolean
}

export async function banUser(ctx: AppContext, db: Tx, userId: string, actorId: string | null, note?: string) {
  await db.user.update({ where: { id: userId }, data: { bannedAt: ctx.now() } })
  // Kill every session; the access token check also refuses banned users immediately.
  await db.mobileRefreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: ctx.now() } })
  await audit(db, { actorId, action: 'USER_BAN', targetType: 'USER', targetId: userId, meta: note ? { note } : undefined })
}

/** Records a strike and applies the escalation ladder to the user's active strike count. */
export async function issueStrike(
  ctx: AppContext,
  input: { userId: string; reason: SafetyReason; targetType?: SafetyTargetType; targetId?: string; issuedById: string | null; note?: string; /** Also hide the target, with the hold tied to this strike. */ hideTarget?: boolean },
): Promise<StrikeOutcome> {
  const now = ctx.now()
  return ctx.db.$transaction(async (tx) => {
    const strike = await tx.strike.create({
      data: {
        userId: input.userId,
        reason: input.reason,
        targetType: input.targetType,
        targetId: input.targetId,
        issuedById: input.issuedById,
        note: input.note,
        expiresAt: new Date(now.getTime() + STRIKE_TTL_DAYS * DAY_MS),
      },
      select: { id: true },
    })
    if (input.hideTarget && isHideType(input.targetType) && input.targetId) {
      await placeHold(tx, input.targetType, input.targetId, 'STRIKE', now, strike.id)
    }
    const active = await tx.strike.count({ where: { userId: input.userId, revokedAt: null, expiresAt: { gt: now } } })
    const escalation = escalationFor(active)
    let suspendedUntil: Date | null = null
    let banned = false
    if (escalation === 'SUSPEND') {
      suspendedUntil = new Date(now.getTime() + SUSPENSION_DAYS * DAY_MS)
      await tx.user.update({ where: { id: input.userId }, data: { suspendedUntil } })
    } else if (escalation === 'BAN') {
      banned = true
      await banUser(ctx, tx, input.userId, input.issuedById, STRIKE_BAN_NOTE)
    }
    await audit(tx, {
      actorId: input.issuedById,
      action: 'STRIKE_ISSUE',
      targetType: 'USER',
      targetId: input.userId,
      meta: { strikeId: strike.id, reason: input.reason, active, escalation },
    })
    return { strikeId: strike.id, escalation, suspendedUntil, banned }
  })
}

/** Moderators may act on ordinary users; staff accounts can only be actioned by admins. */
export async function assertCanActOn(db: Tx, actor: AuthUser, ownerId: string) {
  if (ownerId === actor.id) throw forbidden('SELF_ACTION', 'You cannot take moderation action on your own account or content')
  const owner = await db.user.findUnique({ where: { id: ownerId }, select: { role: true } })
  if (owner && owner.role !== 'USER' && actor.role !== 'ADMIN') throw forbidden('STAFF_TARGET', 'Only admins can act on staff accounts')
}
