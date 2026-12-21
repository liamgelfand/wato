import type { Prisma } from '@prisma/client'
import type { Attempt, Dare } from '@wato/contracts'
import type { Db } from '../lib/db.js'
import { conflict, notFound } from '../lib/errors.js'
import type { AppContext, AuthUser } from '../lib/router.js'
import { publicUserSelect, toPublicUser } from './profile.js'
import { blockedUserIds, mutedUserIds } from './social.js'

export const PLAYBACK_TTL_MS = 60 * 60 * 1000

/** Attempts that count as visible clips. */
const ATTEMPT_POSTED = { status: 'POSTED', hiddenAt: null } satisfies Prisma.DareAttemptWhereInput

export const dareSelect = (viewerId: string) =>
  ({
    id: true,
    giverId: true,
    targetUserId: true,
    groupId: true,
    templateId: true,
    title: true,
    description: true,
    category: true,
    status: true,
    expiresAt: true,
    createdAt: true,
    giver: { select: publicUserSelect },
    target: { select: publicUserSelect },
    group: { select: { id: true, name: true } },
    // The viewer's own answer, and the target's answer (only exposed to the giver, see toDare).
    responses: { select: { userId: true, response: true } },
    attempts: { where: { userId: viewerId }, select: { id: true } },
    _count: { select: { attempts: { where: ATTEMPT_POSTED } } },
  }) satisfies Prisma.DareSelect

export type DareRow = Prisma.DareGetPayload<{ select: ReturnType<typeof dareSelect> }>

export function dareState(row: { status: 'OPEN' | 'CANCELED'; expiresAt: Date }, now: Date): Dare['state'] {
  if (row.status === 'OPEN' && row.expiresAt <= now) return 'EXPIRED'
  return row.status
}

export function toDare(row: DareRow, viewerId: string, now: Date): Dare {
  const mine = row.responses.find((r) => r.userId === viewerId)
  const theirs = row.targetUserId ? row.responses.find((r) => r.userId === row.targetUserId) : undefined
  const isGiver = row.giverId === viewerId
  return {
    id: row.id,
    giver: toPublicUser(row.giver),
    invite: row.target
      ? { type: 'USER', user: toPublicUser(row.target) }
      : row.group
        ? { type: 'GROUP', group: { id: row.group.id, name: row.group.name } }
        : null,
    title: row.title,
    description: row.description,
    category: row.category,
    templateId: row.templateId,
    state: dareState(row, now),
    expiresAt: row.expiresAt.toISOString(),
    attemptCount: row._count.attempts,
    myResponse: mine?.response ?? null,
    targetResponse: isGiver && row.targetUserId ? (theirs?.response ?? null) : null,
    myAttemptId: row.attempts[0]?.id ?? null,
    createdAt: row.createdAt.toISOString(),
  }
}

/** Loads a challenge the viewer may see (open challenges are visible to every eligible user); hidden ones and blocked counterparts get the same 404 as a missing one. */
export async function loadVisibleDare(ctx: AppContext, user: AuthUser, id: string) {
  const blocked = await blockedUserIds(ctx.db, user.id)
  const row = await ctx.db.dare.findFirst({
    where: {
      id,
      hiddenAt: null,
      giverId: { notIn: blocked },
      OR: [{ targetUserId: null }, { targetUserId: { notIn: blocked } }],
      giver: { deletedAt: null, bannedAt: null },
    },
    select: dareSelect(user.id),
  })
  if (!row) throw notFound()
  return row
}

/** Tells the invited user (or the active members of the invited group) about a new challenge. Best effort; never gates attempts. */
export async function notifyInvitees(
  db: Db,
  dare: { id: string; title: string; giverId: string; targetUserId: string | null; groupId: string | null },
  giverId: string,
) {
  let userIds: string[] = []
  if (dare.targetUserId) userIds = [dare.targetUserId]
  else if (dare.groupId) {
    const members = await db.groupMember.findMany({ where: { groupId: dare.groupId, status: 'ACTIVE', userId: { not: giverId } }, select: { userId: true } })
    userIds = members.map((m) => m.userId)
  }
  if (userIds.length === 0) return
  await db.notification.createMany({
    data: userIds.map((userId) => ({
      userId,
      type: 'CHALLENGE_INVITE' as const,
      referenceType: 'DARE',
      referenceId: dare.id,
      title: 'New challenge',
      body: dare.title,
    })),
  })
}

export async function activeGroupIds(db: Db, userId: string): Promise<string[]> {
  const rows = await db.groupMember.findMany({ where: { userId, status: 'ACTIVE' }, select: { groupId: true } })
  return rows.map((r) => r.groupId)
}

export async function isActiveMember(db: Db, groupId: string, userId: string): Promise<boolean> {
  return (await db.groupMember.count({ where: { groupId, userId, status: 'ACTIVE' } })) > 0
}

/** Whether `user` was invited to the dare (not the giver). Invites are optional and never gate attempts. */
export async function isRecipient(db: Db, dare: { giverId: string; targetUserId: string | null; groupId: string | null }, userId: string) {
  if (dare.giverId === userId) return false
  if (dare.targetUserId) return dare.targetUserId === userId
  return dare.groupId ? isActiveMember(db, dare.groupId, userId) : false
}

export const attemptSelect = {
  id: true,
  userId: true,
  status: true,
  postedAt: true,
  createdAt: true,
  matchLabel: true,
  user: { select: publicUserSelect },
  dare: {
    select: { id: true, title: true, category: true, groupId: true, giverId: true, giver: { select: publicUserSelect } },
  },
  clip: {
    select: { id: true, status: true, streamUid: true, durationSec: true, failureCode: true, posterKey: true },
  },
} satisfies Prisma.DareAttemptSelect

export type AttemptRow = Prisma.DareAttemptGetPayload<{ select: typeof attemptSelect }>

/** Serializes an attempt. Signed playback URLs are minted only for ready clips. */
export async function toAttempt(ctx: AppContext, row: AttemptRow): Promise<Attempt> {
  const clip = row.clip
  let playback: Attempt['clip']['playback'] = null
  if (clip && clip.status === 'READY') {
    const expires = new Date(ctx.now().getTime() + PLAYBACK_TTL_MS)
    const [video, posterUrl] = await Promise.all([
      ctx.media.video.playback(clip.streamUid, expires),
      clip.posterKey ? ctx.media.storage.presignGet(clip.posterKey, PLAYBACK_TTL_MS / 1000) : Promise.resolve(null),
    ])
    playback = { ...video, posterUrl, expiresAt: expires.toISOString() }
  }
  return {
    id: row.id,
    dare: { id: row.dare.id, title: row.dare.title, category: row.dare.category, giver: toPublicUser(row.dare.giver), groupId: row.dare.groupId },
    user: toPublicUser(row.user),
    status: row.status,
    clip: {
      status: clip?.status ?? 'AWAITING_UPLOAD',
      durationSec: clip?.durationSec ?? null,
      playback,
      failureCode: clip?.failureCode ?? null,
    },
    matchesChallenge: row.matchLabel === 'MATCHES',
    postedAt: row.postedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }
}

export interface AudienceScope {
  scope: 'all' | 'friends' | 'groups' | 'public'
  groupId?: string
  /** Direct lookups by id keep muted authors reachable; lists (feed) leave this unset. */
  ignoreMutes?: boolean
}

/**
 * Which posted attempts a viewer may see. A clip is visible to every eligible user as soon as its media is ready
 * (no giver approval); authors and challenge givers on either side of a block are excluded.
 * - public: every posted attempt (direct lookups, reactions, comments, reports)
 * - friends: the viewer's and their accepted friends' attempts
 * - groups: attempts on challenges invited to a group the viewer is an active member of
 * - all (the feed): friends and groups, plus attempts on challenges the viewer gave. Browse/trending comes later.
 */
export async function postedAttemptsWhere(db: Db, viewerId: string, { scope, groupId, ignoreMutes }: AudienceScope): Promise<Prisma.DareAttemptWhereInput> {
  const [blockedOnly, muted, groupIds, friendships] = await Promise.all([
    blockedUserIds(db, viewerId),
    ignoreMutes ? Promise.resolve([]) : mutedUserIds(db, viewerId),
    activeGroupIds(db, viewerId),
    scope === 'groups' || scope === 'public'
      ? Promise.resolve([])
      : db.friendship.findMany({
          where: { status: 'ACCEPTED', OR: [{ requesterId: viewerId }, { addresseeId: viewerId }] },
          select: { requesterId: true, addresseeId: true },
        }),
  ])
  const blocked = [...blockedOnly, ...muted]
  const friendIds = friendships.map((f) => (f.requesterId === viewerId ? f.addresseeId : f.requesterId))
  const friendsClause: Prisma.DareAttemptWhereInput = { userId: { in: [viewerId, ...friendIds] } }
  const groupsClause: Prisma.DareAttemptWhereInput = {
    dare: { groupId: groupId ? (groupIds.includes(groupId) ? groupId : '-') : { in: groupIds } },
  }
  const audience: Prisma.DareAttemptWhereInput[] = scope === 'friends' ? [friendsClause] : scope === 'groups' ? [groupsClause] : scope === 'public' ? [] : [friendsClause, groupsClause, { dare: { giverId: viewerId } }]
  return {
    status: 'POSTED',
    postedAt: { not: null },
    hiddenAt: null,
    clip: { is: { status: 'READY' } },
    userId: { notIn: blocked },
    user: { deletedAt: null, bannedAt: null },
    dare: { hiddenAt: null, giverId: { notIn: blocked }, giver: { deletedAt: null, bannedAt: null } },
    ...(audience.length > 0 && { AND: [{ OR: audience }] }),
  }
}

/** Only invitees can accept or decline (privately), and only while the challenge is open and unexpired. */
export async function assertCanRespond(
  ctx: AppContext,
  userId: string,
  dare: { id: string; giverId: string; targetUserId: string | null; groupId: string | null; status: 'OPEN' | 'CANCELED'; expiresAt: Date },
) {
  if (!(await isRecipient(ctx.db, dare, userId))) throw notFound()
  if (dareState(dare, ctx.now()) !== 'OPEN') throw conflict('DARE_CLOSED', 'This dare is no longer open')
}
