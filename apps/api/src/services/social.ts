import type { FriendshipState } from '@wato/contracts'
import type { Db } from '../lib/db.js'

const RESERVED = new Set(['admin', 'administrator', 'wato', 'support', 'help', 'api', 'root', 'system', 'moderator', 'me', 'null', 'undefined'])

export const isReservedUsername = (username: string) => RESERVED.has(username.toLowerCase())

/** Ids of users the viewer blocked or who blocked the viewer. Blocks hide users in both directions. */
export async function blockedUserIds(db: Db, viewerId: string): Promise<string[]> {
  const rows = await db.block.findMany({
    where: { OR: [{ blockerId: viewerId }, { blockedId: viewerId }] },
    select: { blockerId: true, blockedId: true },
  })
  return [...new Set(rows.map((b) => (b.blockerId === viewerId ? b.blockedId : b.blockerId)))]
}

/** Ids the viewer muted. Mutes are one-way: they hide that user's content from the viewer's lists only. */
export async function mutedUserIds(db: Db, viewerId: string): Promise<string[]> {
  const rows = await db.mute.findMany({ where: { muterId: viewerId }, select: { mutedId: true } })
  return rows.map((m) => m.mutedId)
}

export async function isBlockedEitherWay(db: Db, a: string, b: string): Promise<boolean> {
  const count = await db.block.count({
    where: { OR: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] },
  })
  return count > 0
}

export async function areFriends(db: Db, a: string, b: string): Promise<boolean> {
  return (await friendshipState(db, a, b)) === 'FRIENDS'
}

export async function friendshipState(db: Db, viewerId: string, otherId: string): Promise<FriendshipState> {
  const row = await db.friendship.findFirst({
    where: {
      OR: [
        { requesterId: viewerId, addresseeId: otherId },
        { requesterId: otherId, addresseeId: viewerId },
      ],
    },
    select: { requesterId: true, status: true },
  })
  if (!row || row.status === 'DECLINED') return 'NONE'
  if (row.status === 'ACCEPTED') return 'FRIENDS'
  return row.requesterId === viewerId ? 'REQUEST_SENT' : 'REQUEST_RECEIVED'
}
