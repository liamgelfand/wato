import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { getClientIp, rateLimit, rateLimitKey } from '@/lib/rate-limit'
import { waitlistSchema } from '@/lib/waitlist'
import { logger } from '@/lib/logger'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const limit = await rateLimit(rateLimitKey('waitlist-ip', getClientIp(request.headers)), 5, 60 * 60 * 1000)
  if (!limit.allowed) {
    return NextResponse.json({ error: 'Too many attempts. Try again later.' }, { status: 429 })
  }

  const body = await request.json().catch(() => null)
  const parsed = waitlistSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 })
  }

  const { email, campus } = parsed.data
  try {
    // Idempotent: a repeat signup looks identical to a first one (no email enumeration).
    await prisma.waitlistEntry.upsert({
      where: { email },
      update: {},
      create: { email, campus: campus || null },
    })
  } catch (error) {
    logger.error({ err: error }, 'waitlist insert failed')
    return NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500 })
  }
  return NextResponse.json({ ok: true }, { status: 201 })
}
