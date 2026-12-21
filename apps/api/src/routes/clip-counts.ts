import { clipCountsSchema, idParamSchema } from '@wato/contracts'
import { forbidden, notFound } from '../lib/errors.js'
import type { Router } from '../lib/router.js'
import { findViewableClip } from '../services/clip-social.js'
import { isActiveMember } from '../services/dares.js'
import { assertNotSuspended } from '../services/moderation.js'
import type { Db } from '../lib/db.js'

/** The count is only ever computed for active members of the challenge's group. */
async function summary(db: Db, viewerId: string, attemptId: string, groupId: string | null) {
  const eligible = groupId !== null && (await isActiveMember(db, groupId, viewerId))
  if (!eligible) return { eligible: false, count: null, mine: false }
  const [count, mine] = await Promise.all([
    db.clipCount.count({ where: { attemptId, user: { deletedAt: null, bannedAt: null } } }),
    db.clipCount.count({ where: { attemptId, userId: viewerId } }),
  ])
  return { eligible: true, count, mine: mine > 0 }
}

export function clipCountRoutes(r: Router) {
  const load = async (db: Db, viewerId: string, attemptId: string) => {
    const clip = await findViewableClip(db, viewerId, attemptId)
    if (!clip) throw notFound()
    const row = await db.dareAttempt.findUnique({ where: { id: attemptId }, select: { dare: { select: { groupId: true } } } })
    if (!row) throw notFound()
    return { clip, groupId: row.dare.groupId }
  }

  r.route({
    method: 'GET',
    url: '/attempts/:id/counts',
    summary: 'Group-only "counts" marks on a clip. Non-members get eligible=false and no count',
    auth: 'adult',
    limits: [{ name: 'counts-read-user', max: 240, windowSec: 60, by: 'user' }],
    params: idParamSchema,
    response: clipCountsSchema,
    async handler({ ctx, user, params }) {
      const { clip, groupId } = await load(ctx.db, user.id, params.id)
      return summary(ctx.db, user.id, clip.id, groupId)
    },
  })

  r.route({
    method: 'PUT',
    url: '/attempts/:id/counts',
    summary: 'Mark a clip as counting (idempotent). Active members of the challenge group only, never your own clip',
    auth: 'adult',
    limits: [{ name: 'counts-write-user', max: 60, windowSec: 60, by: 'user' }],
    params: idParamSchema,
    response: clipCountsSchema,
    async handler({ ctx, user, params }) {
      assertNotSuspended(user, ctx.now())
      const { clip, groupId } = await load(ctx.db, user.id, params.id)
      if (clip.ownerId === user.id) throw forbidden('OWN_CLIP', 'You cannot mark your own clip')
      if (!groupId || !(await isActiveMember(ctx.db, groupId, user.id))) throw forbidden('NOT_GROUP_MEMBER', 'Only members of the challenge group can do this')
      await ctx.db.clipCount.upsert({
        where: { attemptId_userId: { attemptId: clip.id, userId: user.id } },
        create: { attemptId: clip.id, userId: user.id },
        update: {},
      })
      return summary(ctx.db, user.id, clip.id, groupId)
    },
  })

  r.route({
    method: 'DELETE',
    url: '/attempts/:id/counts',
    summary: 'Undo your "counts" mark (idempotent)',
    auth: 'adult',
    limits: [{ name: 'counts-write-user', max: 60, windowSec: 60, by: 'user' }],
    params: idParamSchema,
    response: clipCountsSchema,
    async handler({ ctx, user, params }) {
      const { clip, groupId } = await load(ctx.db, user.id, params.id)
      await ctx.db.clipCount.deleteMany({ where: { attemptId: clip.id, userId: user.id } })
      return summary(ctx.db, user.id, clip.id, groupId)
    },
  })
}
