import { idParamSchema, juryAssignmentListSchema, juryCaseSchema, juryVoteRequestSchema } from '@wato/contracts'
import type { Router } from '../lib/router.js'
import { attemptSelect, toAttempt } from '../services/dares.js'
import { castVote, loadAssignment } from '../services/jury.js'

/**
 * Jury duty is blind: a juror sees the clip and their own vote only. Tallies, other jurors and
 * outcomes are never returned, and there is no public vote anywhere in the API.
 */
export function juryRoutes(r: Router) {
  r.route({
    method: 'GET',
    url: '/jury/cases',
    summary: 'Clips you were randomly selected to judge (open, not yet voted)',
    auth: 'adult',
    limits: [{ name: 'jury-read-user', max: 120, windowSec: 60, by: 'user' }],
    response: juryAssignmentListSchema,
    async handler({ ctx, user }) {
      const rows = await ctx.db.juryAssignment.findMany({
        where: { jurorId: user.id, vote: null, case: { status: 'OPEN', expiresAt: { gt: ctx.now() } } },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { case: { select: { id: true, expiresAt: true, attempt: { select: attemptSelect } } } },
      })
      const items = await Promise.all(
        rows.map(async ({ case: c }) => ({
          id: c.id,
          attempt: await toAttempt(ctx, c.attempt),
          expiresAt: c.expiresAt.toISOString(),
          myVote: null,
        })),
      )
      return { items }
    },
  })

  r.route({
    method: 'GET',
    url: '/jury/cases/:id',
    summary: 'One case you are a juror on',
    auth: 'adult',
    limits: [{ name: 'jury-read-user', max: 120, windowSec: 60, by: 'user' }],
    params: idParamSchema,
    response: juryCaseSchema,
    async handler({ ctx, user, params }) {
      const a = await loadAssignment(ctx, user, params.id)
      const attempt = await ctx.db.dareAttempt.findUniqueOrThrow({ where: { id: a.case.attemptId }, select: attemptSelect })
      return { id: a.case.id, attempt: await toAttempt(ctx, attempt), expiresAt: a.case.expiresAt.toISOString(), myVote: a.vote }
    },
  })

  r.route({
    method: 'POST',
    url: '/jury/cases/:id/vote',
    summary: 'Cast your one blind vote. Rejections need a reason code. Nothing is revealed until the case closes',
    auth: 'adult',
    limits: [{ name: 'jury-vote-user', max: 60, windowSec: 3600, by: 'user' }],
    params: idParamSchema,
    body: juryVoteRequestSchema,
    status: 204,
    async handler({ ctx, user, params, body }) {
      await castVote(ctx, user, params.id, body)
    },
  })
}
