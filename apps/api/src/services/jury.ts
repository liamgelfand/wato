import { randomInt } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { conflict, notFound } from '../lib/errors.js'
import type { AppContext, AuthUser } from '../lib/router.js'
import { PLAYBACK_TTL_MS } from './dares.js'
import { audit } from './moderation.js'
import { jurorWeight, shouldRevoke, tally } from './reputation.js'

/** SPEC-V2 section 3: a random jury of 3-5 with blind votes. We draw 5 and need 3 votes. */
export const JURY_SIZE = 5
export const JURY_QUORUM = 3
export const JURY_WINDOW_MS = 48 * 3_600_000
const CANDIDATE_POOL = 300

function shuffle<T>(items: T[]): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[a[i], a[j]] = [a[j] as T, a[i] as T]
  }
  return a
}

/**
 * Users who may judge this attempt: adult, campus-verified on the author's campus, in good standing,
 * with voting rights, and not a participant (author, dare-giver, group members of the dare) nor a
 * friend of the author or the giver, nor blocked either way with them.
 */
export async function eligibleJurorIds(ctx: AppContext, attemptId: string): Promise<string[]> {
  const attempt = await ctx.db.dareAttempt.findUnique({
    where: { id: attemptId },
    select: { userId: true, user: { select: { campusId: true } }, dare: { select: { giverId: true, groupId: true } } },
  })
  if (!attempt) throw notFound()
  const participants = [attempt.userId, attempt.dare.giverId]
  const [friendships, blocks] = await Promise.all([
    ctx.db.friendship.findMany({
      where: { status: 'ACCEPTED', OR: [{ requesterId: { in: participants } }, { addresseeId: { in: participants } }] },
      select: { requesterId: true, addresseeId: true },
    }),
    ctx.db.block.findMany({
      where: { OR: [{ blockerId: { in: participants } }, { blockedId: { in: participants } }] },
      select: { blockerId: true, blockedId: true },
    }),
  ])
  const excluded = new Set(participants)
  for (const f of friendships) {
    excluded.add(f.requesterId)
    excluded.add(f.addresseeId)
  }
  for (const b of blocks) {
    excluded.add(b.blockerId)
    excluded.add(b.blockedId)
  }
  const now = ctx.now()
  const rows = await ctx.db.user.findMany({
    where: {
      id: { notIn: [...excluded] },
      deletedAt: null,
      bannedAt: null,
      ageConfirmedAt: { not: null },
      eduVerifiedAt: { not: null },
      ...(attempt.user.campusId ? { campusId: attempt.user.campusId } : { id: '-' }),
      AND: [
        { OR: [{ suspendedUntil: null }, { suspendedUntil: { lte: now } }] },
        { OR: [{ voterReputation: { is: null } }, { voterReputation: { is: { revokedAt: null } } }] },
      ],
      ...(attempt.dare.groupId ? { groupMemberships: { none: { groupId: attempt.dare.groupId, status: 'ACTIVE' } } } : {}),
    },
    select: { id: true },
    take: CANDIDATE_POOL,
  })
  return rows.map((r) => r.id)
}

export async function openJuryCase(ctx: AppContext, attemptId: string, openedById: string | null) {
  const attempt = await ctx.db.dareAttempt.findUnique({
    where: { id: attemptId },
    select: { status: true, hiddenAt: true, dare: { select: { hiddenAt: true } }, clip: { select: { status: true } } },
  })
  if (!attempt) throw notFound()
  if (attempt.hiddenAt || attempt.dare.hiddenAt) throw conflict('INVALID_STATE', 'Hidden content cannot go to a jury')
  if (attempt.clip?.status !== 'READY' || !['PENDING_CONFIRMATION', 'CONFIRMED', 'DISPUTED'].includes(attempt.status)) {
    throw conflict('INVALID_STATE', 'Only posted clips can go to a jury')
  }
  // An expired case that never got all its votes must not block a new one: settle it first.
  const stale = await ctx.db.juryCase.findMany({ where: { attemptId, status: 'OPEN', expiresAt: { lte: ctx.now() } }, select: { id: true } })
  for (const { id } of stale) await closeJuryCase(ctx, id)
  if ((await ctx.db.juryCase.count({ where: { attemptId, status: 'OPEN' } })) > 0) {
    throw conflict('JURY_CASE_OPEN', 'This clip already has an open jury case')
  }
  const jurors = shuffle(await eligibleJurorIds(ctx, attemptId)).slice(0, JURY_SIZE)
  if (jurors.length < JURY_QUORUM) throw conflict('NOT_ENOUGH_JURORS', 'Not enough eligible jurors on this campus')

  const now = ctx.now()
  const created = await ctx.db.$transaction(async (tx) => {
    const c = await tx.juryCase.create({
      data: {
        attemptId,
        quorum: JURY_QUORUM,
        openedById,
        expiresAt: new Date(now.getTime() + JURY_WINDOW_MS),
        assignments: { create: jurors.map((jurorId) => ({ jurorId })) },
      },
      select: { id: true },
    })
    await audit(tx, { actorId: openedById, action: 'JURY_OPEN', targetType: 'CLIP', targetId: attemptId, meta: { caseId: c.id, jurors: jurors.length } })
    return c
  })
  return created.id
}

/** A juror's own open assignment. Anything else (not assigned, closed, expired) is a 404. */
export async function loadAssignment(ctx: AppContext, user: AuthUser, caseId: string) {
  const row = await ctx.db.juryAssignment.findFirst({
    where: { caseId, jurorId: user.id, case: { status: 'OPEN', expiresAt: { gt: ctx.now() }, attempt: JUROR_VISIBLE } },
    select: { id: true, vote: true, case: { select: { id: true, expiresAt: true, attemptId: true } } },
  })
  // Not assigned, closed, expired, or the clip was hidden/taken down: all the same 404.
  if (!row) throw notFound()
  return row
}

/** An attempt a juror may be shown: posted, ready, and neither it nor its dare is hidden. */
export const JUROR_VISIBLE = {
  hiddenAt: null,
  dare: { hiddenAt: null },
  postedAt: { not: null },
  clip: { is: { status: 'READY' as const } },
} satisfies Prisma.DareAttemptWhereInput

export const juryCaseSelect = {
  id: true,
  expiresAt: true,
  attempt: {
    select: {
      dare: { select: { title: true, description: true, category: true } },
      clip: { select: { streamUid: true, durationSec: true, posterKey: true } },
    },
  },
} satisfies Prisma.JuryCaseSelect

type JuryCaseRow = Prisma.JuryCaseGetPayload<{ select: typeof juryCaseSelect }>

/** The blind, minimal juror view of a case. Throws 404 if there is no clip to show. */
export async function toJuryCase(ctx: AppContext, row: JuryCaseRow, myVote: 'VERIFY' | 'REJECT' | null) {
  const clip = row.attempt.clip
  if (!clip) throw notFound()
  const expires = new Date(ctx.now().getTime() + PLAYBACK_TTL_MS)
  const [video, posterUrl] = await Promise.all([
    ctx.media.video.playback(clip.streamUid, expires),
    clip.posterKey ? ctx.media.storage.presignGet(clip.posterKey, PLAYBACK_TTL_MS / 1000) : Promise.resolve(null),
  ])
  return {
    id: row.id,
    dare: row.attempt.dare,
    clip: { durationSec: clip.durationSec, playback: { ...video, posterUrl, expiresAt: expires.toISOString() } },
    expiresAt: row.expiresAt.toISOString(),
    myVote,
  }
}

export async function castVote(
  ctx: AppContext,
  user: AuthUser,
  caseId: string,
  input: { vote: 'VERIFY' | 'REJECT'; reasonCode?: string },
) {
  const assignment = await loadAssignment(ctx, user, caseId)
  const rep = await ctx.db.voterReputation.findUnique({ where: { userId: user.id }, select: { voted: true, agreed: true, revokedAt: true } })
  if (rep?.revokedAt) throw notFound()
  const weight = jurorWeight(rep)
  const { count } = await ctx.db.juryAssignment.updateMany({
    where: { id: assignment.id, vote: null },
    data: { vote: input.vote, reasonCode: input.vote === 'REJECT' ? (input.reasonCode ?? null) : null, weight, votedAt: ctx.now() },
  })
  if (count === 0) throw conflict('ALREADY_VOTED', 'You already voted on this case')
  const pending = await ctx.db.juryAssignment.count({ where: { caseId, vote: null } })
  if (pending === 0) await closeJuryCase(ctx, caseId)
}

/**
 * Closes a case. Below quorum nothing changes (NO_QUORUM, no reputation effect). Otherwise the weighted
 * majority decides; a tie verifies. Only that final outcome can change the clip, so a single rejection
 * never does anything on its own, and no points are ever clawed back by a jury.
 */
export async function closeJuryCase(ctx: AppContext, caseId: string): Promise<'VERIFIED' | 'REJECTED' | 'NO_QUORUM' | null> {
  const now = ctx.now()
  return ctx.db.$transaction(async (tx) => {
    const c = await tx.juryCase.findUnique({
      where: { id: caseId },
      select: { id: true, status: true, quorum: true, attemptId: true, attempt: { select: { hiddenAt: true, dare: { select: { hiddenAt: true } } } }, assignments: { select: { jurorId: true, vote: true, weight: true } } },
    })
    if (!c || c.status !== 'OPEN') return null
    const votes = c.assignments.flatMap((a) => (a.vote ? [{ jurorId: a.jurorId, vote: a.vote, weight: a.weight ?? 1 }] : []))

    // Taken down while open: end the case with no outcome and no effect on the clip or on reputation.
    const takenDown = c.attempt.hiddenAt !== null || c.attempt.dare.hiddenAt !== null
    if (takenDown || votes.length < c.quorum) {
      const moved = await tx.juryCase.updateMany({ where: { id: c.id, status: 'OPEN' }, data: { status: 'NO_QUORUM', closedAt: now } })
      if (moved.count === 0) return null
      await audit(tx, { actorId: null, action: 'JURY_NO_QUORUM', targetType: 'CLIP', targetId: c.attemptId, meta: { caseId: c.id, votes: votes.length } })
      return 'NO_QUORUM'
    }

    const outcome = tally(votes)
    const moved = await tx.juryCase.updateMany({ where: { id: c.id, status: 'OPEN' }, data: { status: 'CLOSED', outcome, closedAt: now } })
    if (moved.count === 0) return null

    if (outcome === 'REJECTED') {
      await tx.dareAttempt.updateMany({
        where: { id: c.attemptId, status: { in: ['PENDING_CONFIRMATION', 'CONFIRMED'] } },
        data: { status: 'DISPUTED', decidedAt: now, decisionReason: 'JURY' },
      })
    } else {
      await tx.dareAttempt.updateMany({
        where: { id: c.attemptId, status: { in: ['PENDING_CONFIRMATION', 'DISPUTED'] } },
        data: { status: 'CONFIRMED', decidedAt: now, decisionReason: null },
      })
    }

    const agreedWith = outcome === 'VERIFIED' ? 'VERIFY' : 'REJECT'
    for (const v of votes) {
      const rep = await tx.voterReputation.upsert({
        where: { userId: v.jurorId },
        create: { userId: v.jurorId, voted: 1, agreed: v.vote === agreedWith ? 1 : 0 },
        update: { voted: { increment: 1 }, ...(v.vote === agreedWith ? { agreed: { increment: 1 } } : {}) },
        select: { voted: true, agreed: true, revokedAt: true },
      })
      if (!rep.revokedAt && shouldRevoke(rep)) {
        await tx.voterReputation.update({ where: { userId: v.jurorId }, data: { revokedAt: now } })
        await audit(tx, { actorId: null, action: 'VOTING_REVOKED', targetType: 'USER', targetId: v.jurorId, meta: { voted: rep.voted, agreed: rep.agreed } })
      }
    }
    await audit(tx, { actorId: null, action: 'JURY_CLOSE', targetType: 'CLIP', targetId: c.attemptId, meta: { caseId: c.id, outcome, votes: votes.length } })
    return outcome
  })
}

/** Scheduler entry point: closes every open case past its deadline. Returns how many were processed. */
export async function closeDueJuryCases(ctx: AppContext): Promise<number> {
  const due = await ctx.db.juryCase.findMany({ where: { status: 'OPEN', expiresAt: { lte: ctx.now() } }, select: { id: true } })
  let n = 0
  for (const { id } of due) if ((await closeJuryCase(ctx, id)) !== null) n++
  return n
}
