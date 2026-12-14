import type { Prisma, SafetyReason, SafetyTargetType } from '@prisma/client'
import type { Db } from '../lib/db.js'
import { forbidden, notFound } from '../lib/errors.js'
import type { AppContext, AuthUser } from '../lib/router.js'

export const STRIKE_TTL_DAYS = 180
export const SUSPENSION_DAYS = 7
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
  const a = await db.dareAttempt.findUnique({ where: { id }, select: { userId: true, hiddenAt: true } })
  if (!a) throw notFound()
  return { type, id, ownerId: a.userId, hidden: a.hiddenAt !== null }
}

/** Hides or restores a dare or clip. Returns false when the state already matched. */
export async function setHidden(db: Tx, type: 'DARE' | 'CLIP', id: string, hidden: boolean, now: Date): Promise<boolean> {
  const where = hidden ? { id, hiddenAt: null } : { id, hiddenAt: { not: null } }
  const data = { hiddenAt: hidden ? now : null }
  const res = type === 'DARE' ? await db.dare.updateMany({ where, data }) : await db.dareAttempt.updateMany({ where, data })
  return res.count === 1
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
  input: { userId: string; reason: SafetyReason; targetType?: SafetyTargetType; targetId?: string; issuedById: string | null; note?: string },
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
    const active = await tx.strike.count({ where: { userId: input.userId, revokedAt: null, expiresAt: { gt: now } } })
    const escalation = escalationFor(active)
    let suspendedUntil: Date | null = null
    let banned = false
    if (escalation === 'SUSPEND') {
      suspendedUntil = new Date(now.getTime() + SUSPENSION_DAYS * DAY_MS)
      await tx.user.update({ where: { id: input.userId }, data: { suspendedUntil } })
    } else if (escalation === 'BAN') {
      banned = true
      await banUser(ctx, tx, input.userId, input.issuedById, 'strike limit reached')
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
