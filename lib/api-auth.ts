import type { UserRole } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { verifyAccessToken } from '@/lib/mobile-tokens'

export interface ApiUser {
  id: string
  email: string
  username: string
  name: string | null
  role: UserRole
  avatarUrl: string | null
}

const apiUserSelect = {
  id: true,
  email: true,
  username: true,
  name: true,
  role: true,
  avatarUrl: true,
} as const

/**
 * Resolve the caller from a Bearer access token or the web session. The user row is re-read
 * on every call: both token types embed role/username for days, so the embedded claims can be
 * stale (demoted moderator, deleted account).
 */
export async function getApiUser(request?: Request): Promise<ApiUser | null> {
  if (request) {
    const header = request.headers.get('authorization')
    if (header?.startsWith('Bearer ')) {
      const payload = await verifyAccessToken(header.slice(7))
      // An invalid bearer token must not silently fall back to a cookie session.
      if (!payload) return null
      return prisma.user.findUnique({ where: { id: payload.sub }, select: apiUserSelect })
    }
  }

  const session = await auth()
  if (!session?.user?.id) return null

  return prisma.user.findUnique({ where: { id: session.user.id }, select: apiUserSelect })
}

export async function requireApiUser(request?: Request): Promise<ApiUser> {
  const user = await getApiUser(request)
  if (!user) {
    throw new Error('UNAUTHORIZED')
  }
  return user
}
