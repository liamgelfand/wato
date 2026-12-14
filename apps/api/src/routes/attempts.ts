import { randomBytes } from 'node:crypto'
import { Prisma } from '@prisma/client'
import {
  attemptSchema,
  createAttemptRequestSchema,
  createdAttemptSchema,
  disputeAttemptRequestSchema,
  idParamSchema,
} from '@wato/contracts'
import { conflict, notFound } from '../lib/errors.js'
import type { AppContext, AuthUser, Router } from '../lib/router.js'
import {
  assertCanRespond,
  attemptSelect,
  loadVisibleDare,
  postedAttemptsWhere,
  toAttempt,
  type AttemptRow,
} from '../services/dares.js'
import { assertNotSuspended } from '../services/moderation.js'
import { blockedUserIds, isBlockedEitherWay } from '../services/social.js'

const UPLOAD_WINDOW_MS = 30 * 60 * 1000
const POSTER_URL_TTL_SEC = 15 * 60
const POSTER_EXT = { 'image/jpeg': 'jpg', 'image/webp': 'webp' } as const
const POSTER_MAX_BYTES = 512 * 1024

/** The caller's own attempt (any state), or an attempt they may see in a feed, or one on a dare they gave. */
async function loadAttempt(ctx: AppContext, user: AuthUser, id: string): Promise<AttemptRow> {
  const [where, blocked] = await Promise.all([
    postedAttemptsWhere(ctx.db, user.id, { scope: 'all', ignoreMutes: true }),
    blockedUserIds(ctx.db, user.id),
  ])
  const row = await ctx.db.dareAttempt.findFirst({
    where: {
      id,
      hiddenAt: null,
      dare: { hiddenAt: null },
      OR: [
        { userId: user.id },
        where,
        { dare: { giverId: user.id }, userId: { notIn: blocked }, status: { in: ['PENDING_CONFIRMATION', 'CONFIRMED', 'DISPUTED'] } },
      ],
    },
    select: attemptSelect,
  })
  if (!row) throw notFound()
  return row
}

/** Group-dare attempt awaiting this giver's decision. Foreign, missing and blocked all look like 404. */
async function loadDecidable(ctx: AppContext, user: AuthUser, id: string) {
  const row = await ctx.db.dareAttempt.findFirst({
    where: { id, dare: { giverId: user.id, groupId: { not: null } } },
    select: { id: true, userId: true, status: true },
  })
  if (!row || (await isBlockedEitherWay(ctx.db, user.id, row.userId))) throw notFound()
  return row
}

export function attemptRoutes(r: Router) {
  r.route({
    method: 'POST',
    url: '/dares/:id/attempts',
    summary: 'Start an attempt: returns a Stream direct upload URL (and an R2 presigned poster URL)',
    auth: 'adult',
    limits: [
      { name: 'attempt-create-user', max: 20, windowSec: 3600, by: 'user' },
      { name: 'attempt-create-ip', max: 100, windowSec: 3600, by: 'ip' },
    ],
    params: idParamSchema,
    body: createAttemptRequestSchema,
    response: createdAttemptSchema,
    status: 201,
    async handler({ ctx, user, params, body }) {
      assertNotSuspended(user, ctx.now())
      const dare = await loadVisibleDare(ctx, user, params.id)
      await assertCanRespond(ctx, user.id, dare)

      const existing = await ctx.db.dareAttempt.findUnique({
        where: { dareId_userId: { dareId: dare.id, userId: user.id } },
        select: { id: true, status: true, clip: { select: { streamUid: true, posterKey: true, pendingPosterKey: true } } },
      })
      if (existing && existing.status !== 'FAILED' && existing.status !== 'UPLOADING') {
        throw conflict('ALREADY_ATTEMPTED', 'You already attempted this dare')
      }

      const now = ctx.now()
      const uploadExpiresAt = new Date(now.getTime() + UPLOAD_WINDOW_MS)
      const maxDurationSeconds = ctx.env.CLIP_MAX_SECONDS
      const video = await ctx.media.video.createDirectUpload({
        maxDurationSeconds,
        expiresAt: uploadExpiresAt,
        meta: { dareId: dare.id, userId: user.id },
      })

      let posterKey: string | null = null
      let poster: { method: 'PUT'; url: string; headers: Record<string, string>; expiresAt: string } | null = null
      try {
        if (body.poster) {
          posterKey = `posters/${user.id}/${randomBytes(16).toString('hex')}.${POSTER_EXT[body.poster.contentType]}`
          const signed = await ctx.media.storage.presignPut({
            key: posterKey,
            contentType: body.poster.contentType,
            contentLength: body.poster.bytes,
            expiresInSec: POSTER_URL_TTL_SEC,
          })
          poster = { method: 'PUT', ...signed, expiresAt: new Date(now.getTime() + POSTER_URL_TTL_SEC * 1000).toISOString() }
        }

        const clipData = { streamUid: video.uid, status: 'AWAITING_UPLOAD' as const, uploadExpiresAt, pendingPosterKey: posterKey, posterKey: null, durationSec: null, failureCode: null, readyAt: null }
        const row = await ctx.db.$transaction(async (tx) => {
          if (existing) {
            await tx.clip.deleteMany({ where: { attemptId: existing.id } })
            await tx.dareAttempt.update({ where: { id: existing.id }, data: { status: 'UPLOADING', postedAt: null } })
          }
          const attempt = existing ?? (await tx.dareAttempt.create({ data: { dareId: dare.id, userId: user.id }, select: { id: true } }))
          await tx.clip.create({ data: { attemptId: attempt.id, ...clipData } })
          await tx.dareResponse.upsert({
            where: { dareId_userId: { dareId: dare.id, userId: user.id } },
            create: { dareId: dare.id, userId: user.id, response: 'ACCEPTED' },
            update: { response: 'ACCEPTED', respondedAt: now },
          })
          return tx.dareAttempt.findUniqueOrThrow({ where: { id: attempt.id }, select: attemptSelect })
        })
        if (existing?.clip) {
          // The replaced upload slot is abandoned; clean it up without failing the request.
          void ctx.media.video.deleteVideo(existing.clip.streamUid).catch(() => undefined)
          const old = existing.clip.posterKey ?? existing.clip.pendingPosterKey
          if (old) void ctx.media.storage.delete(old).catch(() => undefined)
        }
        return {
          attempt: await toAttempt(ctx, row),
          upload: {
            video: { method: 'POST' as const, url: video.uploadUrl, headers: {}, expiresAt: uploadExpiresAt.toISOString() },
            poster,
            maxDurationSeconds,
          },
        }
      } catch (err) {
        void ctx.media.video.deleteVideo(video.uid).catch(() => undefined)
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw conflict('ALREADY_ATTEMPTED', 'You already attempted this dare')
        }
        throw err
      }
    },
  })

  r.route({
    method: 'GET',
    url: '/attempts/:id',
    summary: 'An attempt and its processing status (yours, one in your feed, or on a dare you gave)',
    auth: 'adult',
    params: idParamSchema,
    response: attemptSchema,
    async handler({ ctx, user, params }) {
      return toAttempt(ctx, await loadAttempt(ctx, user, params.id))
    },
  })

  r.route({
    method: 'POST',
    url: '/attempts/:id/uploaded',
    summary: 'Tell the API the upload(s) finished: verifies the poster in R2 and marks the clip as processing',
    auth: 'adult',
    limits: [{ name: 'attempt-uploaded-user', max: 60, windowSec: 3600, by: 'user' }],
    params: idParamSchema,
    response: attemptSchema,
    async handler({ ctx, user, params }) {
      const attempt = await ctx.db.dareAttempt.findFirst({
        where: { id: params.id, userId: user.id },
        select: { id: true, status: true, clip: { select: { id: true, status: true, uploadExpiresAt: true, pendingPosterKey: true } } },
      })
      if (!attempt?.clip) throw notFound()
      const { clip } = attempt
      if (attempt.status === 'UPLOADING' && clip.status === 'AWAITING_UPLOAD') {
        if (clip.uploadExpiresAt <= ctx.now()) throw conflict('UPLOAD_EXPIRED', 'The upload window has expired; start a new attempt')
        let posterKey: string | null = null
        if (clip.pendingPosterKey) {
          const info = await ctx.media.storage.head(clip.pendingPosterKey)
          const okType = info?.contentType === 'image/jpeg' || info?.contentType === 'image/webp'
          if (info && okType && info.size > 0 && info.size <= POSTER_MAX_BYTES) posterKey = clip.pendingPosterKey
          else await ctx.media.storage.delete(clip.pendingPosterKey).catch(() => undefined)
        }
        // Compare-and-set: the webhook may already have advanced the clip to READY.
        await ctx.db.$transaction(async (tx) => {
          const moved = await tx.clip.updateMany({
            where: { id: clip.id, status: 'AWAITING_UPLOAD' },
            data: { status: 'PROCESSING', pendingPosterKey: null, posterKey },
          })
          if (moved.count === 1) await tx.dareAttempt.updateMany({ where: { id: attempt.id, status: 'UPLOADING' }, data: { status: 'PROCESSING' } })
        })
      }
      return toAttempt(ctx, await loadAttempt(ctx, user, params.id))
    },
  })

  r.route({
    method: 'POST',
    url: '/attempts/:id/confirm',
    summary: 'Dare-giver confirms a group-dare clip',
    auth: 'adult',
    limits: [{ name: 'attempt-decide-user', max: 200, windowSec: 3600, by: 'user' }],
    params: idParamSchema,
    response: attemptSchema,
    async handler({ ctx, user, params }) {
      await loadDecidable(ctx, user, params.id)
      const { count } = await ctx.db.dareAttempt.updateMany({
        where: { id: params.id, status: 'PENDING_CONFIRMATION', dare: { giverId: user.id } },
        data: { status: 'CONFIRMED', decidedAt: ctx.now(), decisionReason: null },
      })
      if (count === 0) throw conflict('INVALID_STATE', 'This clip is not waiting for confirmation')
      return toAttempt(ctx, await loadAttempt(ctx, user, params.id))
    },
  })

  r.route({
    method: 'POST',
    url: '/attempts/:id/dispute',
    summary: 'Dare-giver disputes a group-dare clip (hides it from feeds; the completer can appeal in a later step)',
    auth: 'adult',
    limits: [{ name: 'attempt-decide-user', max: 200, windowSec: 3600, by: 'user' }],
    params: idParamSchema,
    body: disputeAttemptRequestSchema,
    response: attemptSchema,
    async handler({ ctx, user, params, body }) {
      await loadDecidable(ctx, user, params.id)
      const { count } = await ctx.db.dareAttempt.updateMany({
        where: { id: params.id, status: 'PENDING_CONFIRMATION', dare: { giverId: user.id } },
        data: { status: 'DISPUTED', decidedAt: ctx.now(), decisionReason: body.reason },
      })
      if (count === 0) throw conflict('INVALID_STATE', 'This clip is not waiting for confirmation')
      return toAttempt(ctx, await loadAttempt(ctx, user, params.id))
    },
  })

  r.route({
    method: 'DELETE',
    url: '/attempts/:id',
    summary: 'Delete your own attempt and its video',
    auth: 'adult',
    params: idParamSchema,
    status: 204,
    async handler({ ctx, user, params, req }) {
      const row = await ctx.db.dareAttempt.findFirst({
        where: { id: params.id, userId: user.id },
        select: { id: true, clip: { select: { streamUid: true, posterKey: true, pendingPosterKey: true } } },
      })
      if (!row) throw notFound()
      const { count } = await ctx.db.dareAttempt.deleteMany({ where: { id: row.id, userId: user.id } })
      if (count === 0) throw notFound()
      if (row.clip) {
        ctx.media.video.deleteVideo(row.clip.streamUid).catch((err: unknown) => req.log.warn({ err }, 'media cleanup failed'))
        for (const key of [row.clip.posterKey, row.clip.pendingPosterKey]) {
          if (key) ctx.media.storage.delete(key).catch((err: unknown) => req.log.warn({ err }, 'media cleanup failed'))
        }
      }
    },
  })
}
