import type { Prisma } from '@prisma/client'
import type { Message } from '@wato/contracts'
import type { Db } from '../lib/db.js'
import { notFound } from '../lib/errors.js'
import type { AppContext, AuthUser } from '../lib/router.js'
import { publicUserSelect } from './profile.js'
import { isBlockedEitherWay } from './social.js'

/** A pair has exactly one thread: the smaller id is always user A. */
export const orderedPair = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a])

export const messageSelect = { id: true, threadId: true, senderId: true, body: true, createdAt: true } satisfies Prisma.DirectMessageSelect
export type MessageRow = Prisma.DirectMessageGetPayload<{ select: typeof messageSelect }>

export const toMessage = (m: MessageRow): Message => ({
  id: m.id,
  threadId: m.threadId,
  senderId: m.senderId,
  body: m.body,
  createdAt: m.createdAt.toISOString(),
})

export const liveUser = { deletedAt: null, bannedAt: null } as const

export const threadSelect = {
  id: true,
  userAId: true,
  userBId: true,
  userALastReadAt: true,
  userBLastReadAt: true,
  lastMessageAt: true,
  userA: { select: { ...publicUserSelect, deletedAt: true, bannedAt: true } },
  userB: { select: { ...publicUserSelect, deletedAt: true, bannedAt: true } },
} satisfies Prisma.DmThreadSelect

type ThreadRow = Prisma.DmThreadGetPayload<{ select: typeof threadSelect }>

/** A thread from the point of view of one participant. */
export function viewThread(row: ThreadRow, viewerId: string) {
  const mineIsA = row.userAId === viewerId
  return {
    id: row.id,
    mineIsA,
    other: mineIsA ? row.userB : row.userA,
    lastReadAt: mineIsA ? row.userALastReadAt : row.userBLastReadAt,
    lastMessageAt: row.lastMessageAt,
  }
}
export type ThreadView = ReturnType<typeof viewThread>

/**
 * A thread the caller is part of. Strangers, missing threads, blocked counterparts (either direction)
 * and removed accounts all look the same: 404. Blocking hides the whole conversation from both sides.
 */
export async function loadThread(ctx: AppContext, user: AuthUser, id: string): Promise<ThreadView> {
  const row = await ctx.db.dmThread.findFirst({
    where: { id, OR: [{ userAId: user.id }, { userBId: user.id }] },
    select: threadSelect,
  })
  if (!row) throw notFound()
  const view = viewThread(row, user.id)
  if (view.other.deletedAt || view.other.bannedAt || (await isBlockedEitherWay(ctx.db, user.id, view.other.id))) throw notFound()
  return view
}

export function unreadCount(db: Db, threadId: string, otherId: string, lastReadAt: Date | null) {
  return db.directMessage.count({
    where: { threadId, senderId: otherId, hiddenAt: null, ...(lastReadAt && { createdAt: { gt: lastReadAt } }) },
  })
}
