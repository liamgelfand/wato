import { NextResponse } from 'next/server'
import { readJsonBody } from '@/lib/http'
import { prisma } from '@/lib/db'
import { submitVerificationVoteSchema } from '@/lib/validations'
import { awardPoints, rejectPendingAttempt, AttemptNotPendingError } from '@/lib/points'
import { createNotification } from '@/lib/notifications'
import { requireApiPermission, requireApiUser } from '@/lib/auth-guards'
import { Permissions } from '@/lib/permissions'
import type { Prisma, VerificationVoteType } from '@prisma/client'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: routeAttemptId } = await params
    const session = await requireApiUser()
    if (session instanceof NextResponse) return session

    const denied = requireApiPermission(session.user.role, Permissions.ATTEMPTS_VERIFY)
    if (denied) return denied

    const body = await readJsonBody(request)

    const validation = submitVerificationVoteSchema.safeParse({
      attemptId: routeAttemptId,
      ...(typeof body === 'object' && body !== null ? body : {}),
    })

    if (!validation.success) {
      return NextResponse.json(
        { error: validation.error.issues[0].message },
        { status: 400 }
      )
    }

    const { attemptId, vote, reason } = validation.data

    const attempt = await prisma.attempt.findUnique({
      where: { id: attemptId },
      include: { challenge: true },
    })

    if (!attempt) {
      return NextResponse.json({ error: 'Attempt not found' }, { status: 404 })
    }

    if (attempt.status !== 'PENDING') {
      return NextResponse.json(
        { error: 'Attempt is not pending verification' },
        { status: 400 }
      )
    }

    if (attempt.userId === session.user.id) {
      return NextResponse.json(
        { error: 'Cannot verify your own attempt' },
        { status: 400 }
      )
    }

    const existingVote = await prisma.verificationVote.findUnique({
      where: {
        attemptId_voterId: {
          attemptId,
          voterId: session.user.id,
        },
      },
    })

    if (existingVote) {
      return NextResponse.json(
        { error: 'You have already reviewed this attempt' },
        { status: 400 }
      )
    }

    // The vote is written inside the same transaction that claims the attempt, so a reviewer who
    // loses a race (or whose claim fails) leaves no stray VerificationVote behind.
    const recordVote = async (tx: Prisma.TransactionClient) => {
      await tx.verificationVote.create({
        data: {
          attemptId,
          voterId: session.user.id,
          vote: vote as VerificationVoteType,
          reason: reason || null,
        },
      })
    }

    if (vote === 'VERIFY') {
      await awardPoints(attempt.userId, attemptId, attempt.challenge.points, recordVote)
    } else {
      if (!(await rejectPendingAttempt(attemptId, recordVote))) {
        return NextResponse.json(
          { error: 'Attempt is not pending verification' },
          { status: 409 }
        )
      }
      await createNotification({
        userId: attempt.userId,
        type: 'ATTEMPT_REJECTED',
        referenceType: 'ATTEMPT',
        referenceId: attemptId,
        title: 'Attempt rejected',
        body: reason
          ? `Your "${attempt.challenge.title}" submission was not approved: ${reason}`
          : `Your "${attempt.challenge.title}" submission was not approved.`,
      })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') {
      // Concurrent duplicate vote by the same reviewer; the transaction rolled back
      return NextResponse.json({ error: 'You have already reviewed this attempt' }, { status: 400 })
    }
    if (error instanceof AttemptNotPendingError) {
      return NextResponse.json({ error: error.message }, { status: 409 })
    }
    console.error('Verification vote error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
