import type { Prisma } from '@prisma/client'
import { prisma } from './db'
import { createNotification } from './notifications'
import { checkAndAwardBadges } from './badges'
import { recordStreakActivity } from './streaks'
import { getFriendIds } from './friends'

export class AttemptNotPendingError extends Error {
  constructor() {
    super('Attempt is not pending verification')
    this.name = 'AttemptNotPendingError'
  }
}

/**
 * Atomically move a PENDING attempt to REJECTED. Returns false if it was no longer pending
 * (already reviewed by someone else), so a concurrent approve/reject cannot flip the result.
 */
export async function rejectPendingAttempt(
  attemptId: string,
  /** Runs in the same transaction, only if the attempt was claimed (e.g. to record the vote). */
  withinTransaction?: (tx: Prisma.TransactionClient) => Promise<void>
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const result = await tx.attempt.updateMany({
      where: { id: attemptId, status: 'PENDING' },
      data: { status: 'REJECTED' },
    })
    if (result.count !== 1) return false
    if (withinTransaction) await withinTransaction(tx)
    return true
  })
}

/** Approve a PENDING attempt and credit the ledger exactly once. Throws AttemptNotPendingError otherwise. */
export async function awardPoints(
  userId: string,
  attemptId: string,
  points: number,
  /** Runs in the same transaction, only if the attempt was claimed (e.g. to record the vote). */
  withinTransaction?: (tx: Prisma.TransactionClient) => Promise<void>
): Promise<void> {
  // Use a transaction to ensure atomicity
  await prisma.$transaction(async (tx) => {
    // Claim the attempt first: the conditional update is the lock that serialises concurrent
    // reviewers, and refuses drafts / rejected / already-approved attempts.
    const claimed = await tx.attempt.updateMany({
      where: { id: attemptId, userId, status: 'PENDING' },
      data: { status: 'APPROVED' },
    })
    if (claimed.count !== 1) {
      throw new AttemptNotPendingError()
    }
    if (withinTransaction) await withinTransaction(tx)

    // Check if points have already been awarded for this attempt
    const existing = await tx.pointsLedger.findUnique({
      where: { attemptId },
    })

    if (existing) {
      throw new Error('Points have already been awarded for this attempt')
    }

    // Create points ledger entry
    await tx.pointsLedger.create({
      data: {
        userId,
        attemptId,
        points,
      },
    })

    // Update user's total points
    await tx.user.update({
      where: { id: userId },
      data: {
        totalPoints: {
          increment: points,
        },
      },
    })
  })

  await createNotification({
    userId,
    type: 'ATTEMPT_APPROVED',
    referenceType: 'ATTEMPT',
    referenceId: attemptId,
    title: 'Challenge Completed!',
    body: `Your attempt was approved! You earned ${points} points!`,
  })

  await recordStreakActivity(userId)
  await checkAndAwardBadges(userId)

  const attempt = await prisma.attempt.findUnique({
    where: { id: attemptId },
    include: { challenge: { select: { title: true } }, user: { select: { username: true, name: true } } },
  })
  if (attempt) {
    const friendIds = await getFriendIds(userId)
    await Promise.all(
      friendIds.map((friendId) =>
        createNotification({
          userId: friendId,
          type: 'FRIEND_ACTIVITY',
          referenceType: 'ATTEMPT',
          referenceId: attemptId,
          title: 'Friend completed a challenge',
          body: `${attempt.user.name || attempt.user.username} completed "${attempt.challenge.title}"`,
        })
      )
    )
  }
}

export async function getUserTotalPoints(userId: string): Promise<number> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { totalPoints: true },
  })

  return user?.totalPoints || 0
}

export async function getUserWeeklyPoints(userId: string): Promise<number> {
  const oneWeekAgo = new Date()
  oneWeekAgo.setDate(oneWeekAgo.getDate() - 7)

  const result = await prisma.pointsLedger.aggregate({
    where: {
      userId,
      createdAt: {
        gte: oneWeekAgo,
      },
    },
    _sum: {
      points: true,
    },
  })

  return result._sum.points || 0
}

export function calculateChallengePoints(basePoints: number, difficulty: string | number): number {
  // Handle both string enum and number difficulty
  let multiplier = 1
  
  if (typeof difficulty === 'string') {
    const multipliers: Record<string, number> = {
      'EASY': 1.0,
      'MEDIUM': 1.5,
      'HARD': 2.0,
      'EXPERT': 3.0,
      'EXTREME': 5.0,
    }
    multiplier = multipliers[difficulty] || 1
  } else {
    // If it's a number (1-5), use it directly as multiplier
    multiplier = difficulty
  }
  
  return Math.round(basePoints * multiplier)
}

