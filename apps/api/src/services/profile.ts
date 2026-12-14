import type { PublicUser, SelfProfile } from '@wato/contracts'
import type { AppContext } from '../lib/router.js'
import { notFound } from '../lib/errors.js'

export const selfSelect = {
  id: true,
  email: true,
  username: true,
  name: true,
  avatarUrl: true,
  bio: true,
  isPrivate: true,
  password: true,
  campus: { select: { slug: true, name: true } },
  emailVerifiedAt: true,
  eduVerifiedAt: true,
  ageConfirmedAt: true,
  createdAt: true,
} as const

export interface SelfProfileSource {
  id: string
  email: string
  username: string
  name: string | null
  avatarUrl: string | null
  bio: string | null
  isPrivate: boolean
  campus: { slug: string; name: string } | null
  emailVerifiedAt: Date | null
  eduVerifiedAt: Date | null
  ageConfirmedAt: Date | null
  createdAt: Date
  /** Either the stored hash (from the DB) or a precomputed flag (from the auth context). */
  password?: string | null
  hasPassword?: boolean
}

export function toSelfProfile(u: SelfProfileSource): SelfProfile {
  return {
    id: u.id,
    email: u.email,
    username: u.username,
    displayName: u.name,
    avatarUrl: u.avatarUrl,
    bio: u.bio,
    isPrivate: u.isPrivate,
    campus: u.campus,
    emailVerified: u.emailVerifiedAt !== null,
    eduVerified: u.eduVerifiedAt !== null,
    ageConfirmed: u.ageConfirmedAt !== null,
    hasPassword: u.hasPassword ?? (u.password !== null && u.password !== undefined),
    createdAt: u.createdAt.toISOString(),
  }
}

export async function loadSelfProfile(ctx: AppContext, userId: string): Promise<SelfProfile> {
  const user = await ctx.db.user.findFirst({ where: { id: userId, deletedAt: null }, select: selfSelect })
  if (!user) throw notFound()
  return toSelfProfile(user)
}

export const publicUserSelect = { id: true, username: true, name: true, avatarUrl: true } as const

export function toPublicUser(u: { id: string; username: string; name: string | null; avatarUrl: string | null }): PublicUser {
  return { id: u.id, username: u.username, displayName: u.name, avatarUrl: u.avatarUrl }
}
