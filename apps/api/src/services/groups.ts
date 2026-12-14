import { randomBytes } from 'node:crypto'
import type { GroupRole, Prisma } from '@prisma/client'
import type { Group } from '@wato/contracts'
import type { Db } from '../lib/db.js'
import { forbidden, notFound } from '../lib/errors.js'
import type { AuthUser } from '../lib/router.js'

export const MAX_GROUP_MEMBERS = 100

export const groupSelect = {
  id: true,
  name: true,
  slug: true,
  description: true,
  avatarUrl: true,
  privacy: true,
  allowCrossCampus: true,
  campusId: true,
  createdAt: true,
  campus: { select: { slug: true, name: true } },
  _count: { select: { members: { where: { status: 'ACTIVE' } } } },
} satisfies Prisma.GroupSelect

export type GroupRow = Prisma.GroupGetPayload<{ select: typeof groupSelect }>

export function toGroup(g: GroupRow, myRole: GroupRole | null): Group {
  return {
    id: g.id,
    name: g.name,
    slug: g.slug,
    description: g.description,
    avatarUrl: g.avatarUrl,
    privacy: g.privacy,
    allowCrossCampus: g.allowCrossCampus,
    campus: g.campus,
    memberCount: g._count.members,
    myRole,
    createdAt: g.createdAt.toISOString(),
  }
}

export function slugify(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .slice(0, 40)
  return base || 'group'
}

export const newSlug = (name: string) => `${slugify(name)}-${randomBytes(3).toString('hex')}`

/** A group belongs to one campus. Members must be campus-verified for it, unless it allows cross-campus. */
export function campusAllows(user: Pick<AuthUser, 'campusId' | 'eduVerifiedAt'>, group: { campusId: string; allowCrossCampus: boolean }) {
  if (!user.eduVerifiedAt || !user.campusId) return false
  return user.campusId === group.campusId || group.allowCrossCampus
}

export function assertCampusAllowed(user: AuthUser, group: { campusId: string; allowCrossCampus: boolean }) {
  if (!user.eduVerifiedAt || !user.campusId) {
    throw forbidden('CAMPUS_VERIFICATION_REQUIRED', 'Verify your campus email first')
  }
  if (!campusAllows(user, group)) {
    throw forbidden('CAMPUS_MISMATCH', 'This group is limited to another campus')
  }
}

export const isAdmin = (role: GroupRole) => role === 'OWNER' || role === 'ADMIN'

/** The caller's active membership, or 404 so non-members cannot probe which group ids exist. */
export async function requireMembership(db: Db, groupId: string, userId: string) {
  const member = await db.groupMember.findUnique({
    where: { groupId_userId: { groupId, userId } },
    select: { id: true, role: true, status: true },
  })
  if (!member || member.status !== 'ACTIVE') throw notFound('Group not found')
  return member
}

/**
 * Called when an account is deleted: ownership passes to the longest-standing admin/member, and
 * groups with nobody else left are removed. Memberships are then dropped.
 */
export async function departAllGroups(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  const owned = await tx.groupMember.findMany({ where: { userId, role: 'OWNER' }, select: { groupId: true } })
  for (const { groupId } of owned) {
    const successor = await tx.groupMember.findFirst({
      where: { groupId, userId: { not: userId }, status: 'ACTIVE', user: { deletedAt: null } },
      orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }], // enum order: OWNER < ADMIN < MEMBER
      select: { id: true },
    })
    if (successor) await tx.groupMember.update({ where: { id: successor.id }, data: { role: 'OWNER' } })
    else await tx.group.delete({ where: { id: groupId } })
  }
  await tx.groupMember.deleteMany({ where: { userId } })
}
