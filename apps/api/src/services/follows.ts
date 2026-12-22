import type { Prisma } from '@prisma/client'
import type { Db } from '../lib/db.js'
import { notFound } from '../lib/errors.js'
import { activeGroupIds, postedAttemptsWhere } from './dares.js'
import { publicUserSelect } from './profile.js'
import { friendshipState, isBlockedEitherWay } from './social.js'

/** Resolves a profile by username. Missing, deleted, banned and blocked (either way) users are all 404. */
export async function loadVisibleUser(db: Db, viewerId: string, username: string) {
  const target = await db.user.findFirst({
    where: { username: { equals: username, mode: 'insensitive' }, deletedAt: null, bannedAt: null },
    select: { ...publicUserSelect, bio: true, isPrivate: true, campus: { select: { slug: true, name: true } } },
  })
  if (!target) throw notFound('User not found')
  if (target.id !== viewerId && (await isBlockedEitherWay(db, viewerId, target.id))) throw notFound('User not found')
  return target
}

/** Private profiles show their follow lists and clips only to the owner and friends. */
export async function canSeeProfileContent(db: Db, viewerId: string, target: { id: string; isPrivate: boolean }): Promise<boolean> {
  if (target.id === viewerId || !target.isPrivate) return true
  return (await friendshipState(db, viewerId, target.id)) === 'FRIENDS'
}

/** Posted, ready, un-hidden clips by `userId` that the viewer may open (no group challenges they are not in). */
export async function profileClipsWhere(db: Db, viewerId: string, userId: string): Promise<Prisma.DareAttemptWhereInput> {
  const [base, groupIds] = await Promise.all([
    postedAttemptsWhere(db, viewerId, { scope: 'public', ignoreMutes: true }),
    activeGroupIds(db, viewerId),
  ])
  return { AND: [base, { userId }, { dare: { OR: [{ groupId: null }, { groupId: { in: groupIds } }] } }] }
}

/** Followers who are still live accounts; the one definition used by profile counts and follow responses. */
export const countFollowers = (db: Db, userId: string) =>
  db.follow.count({ where: { followingId: userId, follower: { deletedAt: null, bannedAt: null } } })

export async function followCounts(db: Db, userId: string, postsWhere: Prisma.DareAttemptWhereInput) {
  const live = { deletedAt: null, bannedAt: null }
  const [posts, followers, following] = await Promise.all([
    db.dareAttempt.count({ where: postsWhere }),
    countFollowers(db, userId),
    db.follow.count({ where: { followerId: userId, following: live } }),
  ])
  return { posts, followers, following }
}
