import { NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { prisma } from '@/lib/db'
import { createAccessToken, createRefreshToken } from '@/lib/mobile-tokens'
import { checkRateLimit, rateLimitKey } from '@/lib/rate-limit'
import { loginSchema } from '@/lib/validations'

// Compared against when the account does not exist so response time doesn't reveal it.
const DUMMY_HASH = '$2b$10$J4Hk21vrJg8GszaCePKT6OnqD7sqWZ0LdrDFqGK3FbtKMKsduwonC'

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    const parsed = loginSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Email and password required' }, { status: 400 })
    }
    const { email, password } = parsed.data

    // Per-account throttle on top of the per-IP middleware limit (defeats distributed guessing)
    if (!(await checkRateLimit(rateLimitKey('login-account', email.toLowerCase()), 10, 15 * 60 * 1000))) {
      return NextResponse.json({ error: 'Too many attempts. Try again later' }, { status: 429 })
    }

    const user = await prisma.user.findUnique({ where: { email } })
    const valid = await bcrypt.compare(password, user?.password ?? DUMMY_HASH)
    if (!user?.password || !valid) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 })
    }

    const accessToken = await createAccessToken(user)
    const refreshToken = await createRefreshToken(user.id)

    return NextResponse.json({
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        name: user.name,
        role: user.role,
        avatarUrl: user.avatarUrl,
        totalPoints: user.totalPoints,
      },
    })
  } catch (error) {
    console.error('Mobile login error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
