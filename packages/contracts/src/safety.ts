import { z } from 'zod'
import { pageSchema, paginationQuerySchema } from './common.js'
import { dareCategorySchema } from './dare.js'
import { publicUserSchema } from './user.js'

export const safetyTargetTypeSchema = z.enum(['USER', 'DARE', 'CLIP', 'COMMENT', 'MESSAGE'])
export type SafetyTargetType = z.infer<typeof safetyTargetTypeSchema>

export const safetyReasonSchema = z.enum([
  'HARASSMENT',
  'SEXUAL',
  'DANGEROUS',
  'ILLEGAL',
  'HATE',
  'SPAM',
  'NON_CONSENT',
  'IMPERSONATION',
  'OTHER',
])
export type SafetyReason = z.infer<typeof safetyReasonSchema>

/** For `CLIP`, `targetId` is the attempt id; for `COMMENT` and `MESSAGE` it is the comment or message id. */
export const createReportRequestSchema = z.object({
  targetType: safetyTargetTypeSchema,
  targetId: z.string().min(1).max(64),
  reason: safetyReasonSchema,
  details: z.string().trim().max(500).optional(),
})
export const reportReceiptSchema = z.object({ id: z.string(), createdAt: z.iso.datetime() })

export const reportStatusSchema = z.enum(['OPEN', 'ACTIONED', 'DISMISSED'])

// ---- mutes ----
export const muteRequestSchema = z.object({ userId: z.string().min(1).max(64) })
export const muteSchema = z.object({ user: publicUserSchema, createdAt: z.iso.datetime() })
export const mutePageSchema = pageSchema(muteSchema)

// ---- strikes and appeals ----
export const strikeSchema = z.object({
  id: z.string(),
  reason: safetyReasonSchema,
  note: z.string().nullable(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  active: z.boolean(),
  appealed: z.boolean(),
})
export const safetyStatusSchema = z.object({
  strikes: z.array(strikeSchema),
  suspendedUntil: z.iso.datetime().nullable(),
  banned: z.boolean(),
})

export const appealRequestSchema = z.object({ message: z.string().trim().min(3).max(500) })
export const appealStrikeRequestSchema = appealRequestSchema.extend({ strikeId: z.string().min(1).max(64) })
export const appealKindSchema = z.enum(['DISPUTE', 'MODERATION'])
export const appealStatusSchema = z.enum(['OPEN', 'UPHELD', 'OVERTURNED'])
export const appealSchema = z.object({
  id: z.string(),
  kind: appealKindSchema,
  attemptId: z.string().nullable(),
  strikeId: z.string().nullable(),
  message: z.string(),
  status: appealStatusSchema,
  resolution: z.string().nullable(),
  createdAt: z.iso.datetime(),
  resolvedAt: z.iso.datetime().nullable(),
})
export type Appeal = z.infer<typeof appealSchema>
export const appealPageSchema = pageSchema(appealSchema)

// ---- jury (blind: no tallies, no other jurors, no voter identities) ----
export const juryRejectionCodeSchema = z.enum(['NOT_THE_DARE', 'NOT_VISIBLE', 'FAKED_OR_EDITED', 'UNSAFE', 'OTHER'])
export const juryVoteRequestSchema = z
  .object({ vote: z.enum(['VERIFY', 'REJECT']), reasonCode: juryRejectionCodeSchema.optional() })
  .refine((v) => v.vote === 'VERIFY' || v.reasonCode !== undefined, {
    path: ['reasonCode'],
    message: 'A reason code is required to reject',
  })
  .refine((v) => v.vote === 'REJECT' || v.reasonCode === undefined, {
    path: ['reasonCode'],
    message: 'Only rejections take a reason code',
  })
/** Everything a juror may see: the clip and the dare text. No attempt/dare ids, no author or giver. */
export const juryCaseSchema = z.object({
  id: z.string(),
  dare: z.object({ title: z.string(), description: z.string(), category: dareCategorySchema }),
  clip: z.object({
    durationSec: z.number().nullable(),
    playback: z.object({ hlsUrl: z.url(), thumbnailUrl: z.url(), posterUrl: z.url().nullable(), expiresAt: z.iso.datetime() }),
  }),
  expiresAt: z.iso.datetime(),
  myVote: z.enum(['VERIFY', 'REJECT']).nullable(),
})
export const juryAssignmentListSchema = z.object({ items: z.array(juryCaseSchema) })

// ---- moderation (moderators and admins) ----
export const moderationQueueQuerySchema = paginationQuerySchema.extend({
  status: reportStatusSchema.default('OPEN'),
  targetType: safetyTargetTypeSchema.optional(),
  priority: z.enum(['HIGH', 'NORMAL']).optional(),
})
export const moderationReportSchema = z.object({
  id: z.string(),
  targetType: safetyTargetTypeSchema,
  targetId: z.string(),
  owner: publicUserSchema.nullable(),
  reason: safetyReasonSchema,
  details: z.string().nullable(),
  status: reportStatusSchema,
  /** Distinct reporters on the same target, across all statuses. */
  targetReportCount: z.number().int(),
  targetHidden: z.boolean(),
  /** Queue order: consent and sexual-content reports first, then oldest first. Target: act within an hour. */
  priority: z.enum(['HIGH', 'NORMAL']),
  automated: z.boolean(),
  /** The reported text, for COMMENT and MESSAGE targets only (the reporter chose to share it). */
  preview: z.string().nullable(),
  resolution: z.string().nullable(),
  createdAt: z.iso.datetime(),
})
export const moderationReportPageSchema = pageSchema(moderationReportSchema)

export const resolveReportRequestSchema = z.object({
  action: z.enum(['DISMISS', 'HIDE', 'REMOVE_AND_STRIKE', 'STRIKE_USER']),
  note: z.string().trim().max(280).optional(),
})
export const takedownRequestSchema = z.object({
  targetType: z.enum(['DARE', 'CLIP', 'COMMENT', 'MESSAGE']),
  targetId: z.string().min(1).max(64),
  reason: safetyReasonSchema,
  strike: z.boolean().default(false),
  note: z.string().trim().max(280).optional(),
})
export const restoreRequestSchema = z.object({
  targetType: z.enum(['DARE', 'CLIP', 'COMMENT', 'MESSAGE']),
  targetId: z.string().min(1).max(64),
  note: z.string().trim().max(280).optional(),
})
export const moderationActionResultSchema = z.object({
  hidden: z.boolean(),
  strikeIssued: z.boolean(),
  userSuspendedUntil: z.iso.datetime().nullable(),
  userBanned: z.boolean(),
})

export const moderationAppealSchema = appealSchema.extend({ user: publicUserSchema })
export const moderationAppealPageSchema = pageSchema(moderationAppealSchema)
export const moderationAppealQuerySchema = paginationQuerySchema.extend({ status: appealStatusSchema.default('OPEN') })
export const resolveAppealRequestSchema = z.object({
  decision: z.enum(['UPHOLD', 'OVERTURN']),
  note: z.string().trim().max(280).optional(),
})

export const banUserRequestSchema = z.object({ note: z.string().trim().max(280).optional() })
export const openJuryCaseRequestSchema = z.object({ attemptId: z.string().min(1).max(64) })
export const juryCaseResultSchema = z.object({
  id: z.string(),
  status: z.enum(['OPEN', 'CLOSED', 'NO_QUORUM']),
  outcome: z.enum(['VERIFIED', 'REJECTED']).nullable(),
  jurors: z.number().int(),
  votes: z.number().int(),
})

export const auditLogQuerySchema = paginationQuerySchema.extend({
  targetType: z.string().max(20).optional(),
  targetId: z.string().max(64).optional(),
})
export const auditEntrySchema = z.object({
  id: z.string(),
  actorId: z.string().nullable(),
  action: z.string(),
  targetType: z.string(),
  targetId: z.string(),
  meta: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.iso.datetime(),
})
export const auditPageSchema = pageSchema(auditEntrySchema)
