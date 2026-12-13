'use server'

import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/db'
import { Permissions } from '@/lib/permissions'
import { requireActionPermission, AuthError } from '@/lib/auth-guards'
import { awardPoints, rejectPendingAttempt, AttemptNotPendingError } from '@/lib/points'

// Server actions are public POST endpoints: validate arguments at runtime, not just in types.
const idSchema = z.string().cuid()
const reportStatusSchema = z.enum(['RESOLVED', 'DISMISSED'])

export async function resolveReportAction(
  reportId: string,
  action: 'RESOLVED' | 'DISMISSED'
): Promise<void> {
  await requireActionPermission(Permissions.REPORTS_RESOLVE)
  const id = idSchema.parse(reportId)
  const status = reportStatusSchema.parse(action)
  await prisma.report.update({
    where: { id },
    data: { status },
  })
  revalidatePath('/admin')
}

export async function hideChallengeAction(challengeId: string): Promise<void> {
  await requireActionPermission(Permissions.CHALLENGES_HIDE)
  const id = idSchema.parse(challengeId)
  await prisma.challenge.update({
    where: { id },
    data: { status: 'HIDDEN' },
  })
  revalidatePath('/admin')
  revalidatePath('/')
}

export async function approveAttemptAction(attemptId: string): Promise<void> {
  const session = await requireActionPermission(Permissions.ATTEMPTS_VERIFY)
  const id = idSchema.parse(attemptId)
  const attempt = await prisma.attempt.findUnique({
    where: { id },
    include: { challenge: true },
  })
  if (!attempt) return
  if (attempt.userId === session.user.id) {
    throw new AuthError('You cannot approve your own attempt', 403)
  }

  try {
    await awardPoints(attempt.userId, id, attempt.challenge.points)
  } catch (error) {
    // Already reviewed (or never submitted): nothing to do.
    if (!(error instanceof AttemptNotPendingError)) throw error
  }
  revalidatePath('/admin')
  revalidatePath(`/attempt/${id}`)
  revalidatePath('/')
}

export async function rejectAttemptAction(attemptId: string): Promise<void> {
  const session = await requireActionPermission(Permissions.ATTEMPTS_VERIFY)
  const id = idSchema.parse(attemptId)
  const attempt = await prisma.attempt.findUnique({
    where: { id },
    select: { userId: true },
  })
  if (!attempt) return
  if (attempt.userId === session.user.id) {
    throw new AuthError('You cannot reject your own attempt', 403)
  }
  await rejectPendingAttempt(id)
  revalidatePath('/admin')
  revalidatePath(`/attempt/${id}`)
}

export async function approveChallengeAction(challengeId: string): Promise<void> {
  const session = await requireActionPermission(Permissions.CHALLENGES_APPROVE)
  const id = idSchema.parse(challengeId)
  const challenge = await prisma.challenge.findUnique({
    where: { id },
    select: { creatorId: true },
  })
  if (!challenge) return
  if (challenge.creatorId === session.user.id) {
    throw new AuthError('You cannot approve your own challenge', 403)
  }
  await prisma.challenge.updateMany({
    where: { id, status: 'PENDING_REVIEW' },
    data: { status: 'ACTIVE' },
  })
  revalidatePath('/admin')
  revalidatePath('/')
  revalidatePath(`/challenge/${id}`)
}

export async function rejectChallengeAction(challengeId: string): Promise<void> {
  const session = await requireActionPermission(Permissions.CHALLENGES_APPROVE)
  const id = idSchema.parse(challengeId)
  const challenge = await prisma.challenge.findUnique({
    where: { id },
    select: { creatorId: true },
  })
  if (!challenge) return
  if (challenge.creatorId === session.user.id) {
    throw new AuthError('You cannot reject your own challenge', 403)
  }
  await prisma.challenge.updateMany({
    where: { id, status: 'PENDING_REVIEW' },
    data: { status: 'REJECTED' },
  })
  revalidatePath('/admin')
  revalidatePath(`/challenge/${id}`)
}
