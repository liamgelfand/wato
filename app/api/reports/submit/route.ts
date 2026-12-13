import { NextResponse } from 'next/server'
import { readJsonBody } from '@/lib/http'
import { getApiUser } from '@/lib/api-auth'
import { checkRateLimit, rateLimitKey } from '@/lib/rate-limit'
import { prisma } from '@/lib/db'
import { canViewAttempt } from '@/lib/attempt-access'
import { submitReportSchema } from '@/lib/validations'
import type { ReportTargetType } from '@prisma/client'

export async function POST(request: Request) {
  try {
    const user = await getApiUser(request)

    if (!user) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      )
    }

    if (!(await checkRateLimit(rateLimitKey('report-submit-user', user.id), 10, 60 * 60 * 1000))) {
      return NextResponse.json({ error: 'Too many reports. Please try again later' }, { status: 429 })
    }

    const body = await readJsonBody(request)
    
    const validation = submitReportSchema.safeParse(body)
    if (!validation.success) {
      return NextResponse.json(
        { error: validation.error.issues[0].message },
        { status: 400 }
      )
    }

    const { targetType, targetId, reason, details } = validation.data

    // Verify target exists
    if (targetType === 'CHALLENGE') {
      const challenge = await prisma.challenge.findUnique({
        where: { id: targetId },
      })
      if (!challenge) {
        return NextResponse.json(
          { error: 'Challenge not found' },
          { status: 404 }
        )
      }
    } else if (targetType === 'ATTEMPT') {
      const attempt = await prisma.attempt.findUnique({
        where: { id: targetId },
        include: { user: { select: { isPrivate: true } } },
      })
      // Reporting must not reveal attempts the reporter cannot see (drafts, private accounts)
      const visible =
        attempt &&
        (await canViewAttempt(
          user.id,
          { userId: attempt.userId, status: attempt.status, ownerIsPrivate: attempt.user.isPrivate },
          user.role
        ))
      if (!attempt || !visible) {
        return NextResponse.json(
          { error: 'Attempt not found' },
          { status: 404 }
        )
      }
    }

    // Don't stack duplicate open reports from the same reporter on the same target
    const duplicate = await prisma.report.findFirst({
      where: { reporterId: user.id, targetType, targetId, status: 'OPEN' },
      select: { id: true },
    })
    if (duplicate) {
      return NextResponse.json({ success: true }, { status: 201 })
    }

    // Create report
    await prisma.report.create({
      data: {
        reporterId: user.id,
        targetType: targetType as ReportTargetType,
        targetId,
        reason,
        details: details || null,
        status: 'OPEN',
      },
    })

    return NextResponse.json({ success: true }, { status: 201 })
  } catch (error) {
    console.error('Report submission error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
