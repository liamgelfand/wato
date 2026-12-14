import type { z } from 'zod'
import type { streamWebhookSchema } from '@wato/contracts'
import type { AppContext } from '../lib/router.js'

type VideoEvent = z.infer<typeof streamWebhookSchema>

/** Slack for container rounding between the requested cap and the duration Stream reports. */
const DURATION_TOLERANCE_SEC = 1

/**
 * Applies a verified Stream event. Every transition is a compare-and-set on the clip status, so duplicate
 * or out-of-order deliveries are harmless. Unknown video ids are ignored (the route still answers 2xx).
 */
export async function applyVideoEvent(ctx: AppContext, event: VideoEvent): Promise<void> {
  const clip = await ctx.db.clip.findUnique({
    where: { streamUid: event.uid },
    select: { id: true, attemptId: true, attempt: { select: { dare: { select: { id: true, groupId: true } } } } },
  })
  if (!clip) return

  const state = event.status?.state
  const live = { in: ['AWAITING_UPLOAD', 'PROCESSING'] as ('AWAITING_UPLOAD' | 'PROCESSING')[] }

  const fail = async (status: 'FAILED' | 'REJECTED', failureCode: string) => {
    const moved = await ctx.db.$transaction(async (tx) => {
      const r = await tx.clip.updateMany({ where: { id: clip.id, status: live }, data: { status, failureCode } })
      if (r.count === 1) await tx.dareAttempt.update({ where: { id: clip.attemptId }, data: { status: 'FAILED', postedAt: null } })
      return r.count === 1
    })
    // Rejected media must not stay in Stream.
    if (moved && status === 'REJECTED') await ctx.media.video.deleteVideo(event.uid).catch(() => undefined)
  }

  if (state === 'error') {
    const code = (event.status?.errorReasonCode ?? event.status?.errReasonCode ?? 'PROCESSING_ERROR').replace(/[^\w.-]/g, '').slice(0, 60)
    return fail('FAILED', code || 'PROCESSING_ERROR')
  }
  if (!(event.readyToStream === true || state === 'ready')) return

  const duration = event.duration
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) return fail('FAILED', 'INVALID_DURATION')
  if (duration > ctx.env.CLIP_MAX_SECONDS + DURATION_TOLERANCE_SEC) return fail('REJECTED', 'CLIP_TOO_LONG')

  const now = ctx.now()
  const { dare } = clip.attempt
  await ctx.db.$transaction(async (tx) => {
    const moved = await tx.clip.updateMany({
      where: { id: clip.id, status: live },
      data: { status: 'READY', durationSec: duration, readyAt: now, failureCode: null },
    })
    if (moved.count === 0) return
    // Direct dares need no confirmation; group dares wait for the dare-giver.
    const direct = dare.groupId === null
    await tx.dareAttempt.update({
      where: { id: clip.attemptId },
      data: { status: direct ? 'CONFIRMED' : 'PENDING_CONFIRMATION', postedAt: now },
    })
    if (direct) await tx.dare.updateMany({ where: { id: dare.id, status: 'OPEN' }, data: { status: 'COMPLETED' } })
  })
}
