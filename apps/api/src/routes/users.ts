import { Prisma } from '@prisma/client'
import {
  acceptedResponseSchema,
  avatarUploadResponseSchema,
  confirmAgeRequestSchema,
  deleteAccountRequestSchema,
  publicProfileSchema,
  selfProfileSchema,
  updateProfileRequestSchema,
  usernameAvailabilityQuerySchema,
  usernameAvailabilityResponseSchema,
  usernameSchema,
} from '@wato/contracts'
import { z } from 'zod'
import { AppError, badRequest, conflict, notFound } from '../lib/errors.js'
import type { Router } from '../lib/router.js'
import { assertAdult } from '../services/auth.js'
import { checkCode, issueCode } from '../services/codes.js'
import { departAllGroups } from '../services/groups.js'
import { loadSelfProfile, publicUserSelect, toPublicUser } from '../services/profile.js'
import { revokeAllSessions } from '../services/sessions.js'
import { friendshipState, isBlockedEitherWay, isReservedUsername } from '../services/social.js'

export function userRoutes(r: Router) {
  r.route({
    method: 'GET',
    url: '/users/me',
    summary: 'Your own profile',
    auth: 'user',
    response: selfProfileSchema,
    handler: ({ ctx, user }) => loadSelfProfile(ctx, user.id),
  })

  r.route({
    method: 'PATCH',
    url: '/users/me',
    summary: 'Update username, display name, bio, privacy; remove avatar',
    auth: 'user',
    limits: [{ name: 'profile-update-user', max: 30, windowSec: 3600, by: 'user' }],
    body: updateProfileRequestSchema,
    response: selfProfileSchema,
    async handler({ ctx, user, body }) {
      if (body.username && body.username.toLowerCase() !== user.username.toLowerCase()) {
        if (isReservedUsername(body.username)) throw conflict('USERNAME_TAKEN', 'That username is taken')
        const clash = await ctx.db.user.findFirst({
          where: { username: { equals: body.username, mode: 'insensitive' }, NOT: { id: user.id } },
          select: { id: true },
        })
        if (clash) throw conflict('USERNAME_TAKEN', 'That username is taken')
      }
      try {
        await ctx.db.user.update({
          where: { id: user.id },
          data: {
            ...(body.username !== undefined && { username: body.username }),
            ...(body.displayName !== undefined && { name: body.displayName }),
            ...(body.bio !== undefined && { bio: body.bio }),
            ...(body.isPrivate !== undefined && { isPrivate: body.isPrivate }),
            ...(body.avatarUrl === null && { avatarUrl: null }),
          },
        })
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw conflict('USERNAME_TAKEN', 'That username is taken')
        }
        throw err
      }
      return loadSelfProfile(ctx, user.id)
    },
  })

  r.route({
    method: 'POST',
    url: '/users/me/age',
    summary: 'Confirm you are 18+ (for accounts created before the age gate)',
    auth: 'user',
    body: confirmAgeRequestSchema,
    status: 204,
    async handler({ ctx, user, body }) {
      const now = ctx.now()
      const dob = assertAdult(body.dateOfBirth, now)
      if (user.ageConfirmedAt) return
      await ctx.db.user.update({ where: { id: user.id }, data: { dateOfBirth: dob, ageConfirmedAt: now } })
    },
  })

  r.route({
    method: 'POST',
    url: '/users/me/avatar/upload-url',
    summary: 'Avatar upload URL (not implemented: 501)',
    auth: 'user',
    response: avatarUploadResponseSchema,
    handler: async () => {
      // TODO(step 4): presigned PUT to a private bucket with server-generated random keys, size cap and
      // content-type allow-list, then confirm the upload by magic-byte check. See docs/API-V2.md.
      throw new AppError(501, 'NOT_IMPLEMENTED', 'Avatar uploads are not available yet')
    },
  })

  r.route({
    method: 'POST',
    url: '/users/me/delete-code',
    summary: 'Email a code that authorises account deletion',
    auth: 'user',
    limits: [{ name: 'delete-code-user', max: 3, windowSec: 3600, by: 'user' }],
    response: acceptedResponseSchema,
    status: 202,
    async handler({ ctx, user, req }) {
      await issueCode(ctx, { userId: user.id, email: user.email, purpose: 'ACCOUNT_DELETE' }, req.log)
      return { status: 'accepted' as const }
    },
  })

  r.route({
    method: 'DELETE',
    url: '/users/me',
    summary: 'Delete your account (soft delete, purged later). Needs the emailed code and your password',
    auth: 'user',
    limits: [{ name: 'delete-account-user', max: 10, windowSec: 3600, by: 'user' }],
    body: deleteAccountRequestSchema,
    status: 204,
    async handler({ ctx, user, body, req }) {
      const row = await ctx.db.user.findUniqueOrThrow({ where: { id: user.id }, select: { password: true, email: true } })
      if (row.password) {
        const ok = body.password ? await ctx.passwords.verify(body.password, row.password) : false
        if (!ok) throw badRequest('INVALID_PASSWORD', 'Incorrect password')
      }
      const codeOk = await checkCode(ctx, { userId: user.id, email: row.email, purpose: 'ACCOUNT_DELETE', code: body.code })
      if (!codeOk) throw badRequest('INVALID_CODE', 'Invalid or expired code')

      await ctx.db.$transaction(async (tx) => {
        await departAllGroups(tx, user.id)
        await tx.friendship.deleteMany({ where: { OR: [{ requesterId: user.id }, { addresseeId: user.id }] } })
        await tx.user.update({ where: { id: user.id }, data: { deletedAt: ctx.now() } })
      })
      await revokeAllSessions(ctx, user.id)
      req.log.info({ userId: user.id }, 'account soft-deleted')
    },
  })

  r.route({
    method: 'GET',
    url: '/users/username-available',
    summary: 'Is a username free?',
    auth: 'user',
    limits: [{ name: 'username-check-user', max: 60, windowSec: 60, by: 'user' }],
    query: usernameAvailabilityQuerySchema,
    response: usernameAvailabilityResponseSchema,
    async handler({ ctx, query, user }) {
      if (isReservedUsername(query.username)) return { available: false }
      const taken = await ctx.db.user.findFirst({
        where: { username: { equals: query.username, mode: 'insensitive' } },
        select: { id: true },
      })
      // Your own current name counts as available to you.
      return { available: !taken || taken.id === user.id }
    },
  })

  r.route({
    method: 'GET',
    url: '/users/:username',
    summary: 'Public profile (404 if missing, deleted or blocked in either direction)',
    auth: 'user',
    limits: [{ name: 'profile-view-user', max: 120, windowSec: 60, by: 'user' }],
    params: z.object({ username: usernameSchema }),
    response: publicProfileSchema,
    async handler({ ctx, user, params }) {
      const target = await ctx.db.user.findFirst({
        where: { username: { equals: params.username, mode: 'insensitive' }, deletedAt: null, bannedAt: null },
        select: { ...publicUserSelect, bio: true, isPrivate: true, campus: { select: { slug: true, name: true } } },
      })
      if (!target) throw notFound('User not found')
      const isSelf = target.id === user.id
      if (!isSelf && (await isBlockedEitherWay(ctx.db, user.id, target.id))) throw notFound('User not found')

      const friendship = isSelf ? 'NONE' : await friendshipState(ctx.db, user.id, target.id)
      const canSeeDetails = isSelf || !target.isPrivate || friendship === 'FRIENDS'
      return {
        ...toPublicUser(target),
        isPrivate: target.isPrivate,
        bio: canSeeDetails ? target.bio : null,
        campus: canSeeDetails ? target.campus : null,
        friendship,
      }
    },
  })
}
