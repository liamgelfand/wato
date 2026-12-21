import { z } from 'zod'
import { pageSchema, paginationQuerySchema } from './common.js'
import { publicUserSchema } from './user.js'

export const dareCategorySchema = z.enum(['FUNNY', 'FITNESS', 'SKILL', 'CREATIVE', 'FOOD', 'SOCIAL', 'OUTDOORS'])
export type DareCategory = z.infer<typeof dareCategorySchema>

/** Dare categories the policy refuses. They are not valid `DareCategory` values; they are what a violation reports. */
export const bannedCategorySchema = z.enum([
  'ILLEGAL',
  'DANGEROUS',
  'SEXUAL',
  'HAZING',
  'ALCOHOL_CHUGGING',
  'NON_CONSENTING',
])
export type BannedCategory = z.infer<typeof bannedCategorySchema>

export const MIN_DARE_HOURS = 1
export const MAX_DARE_HOURS = 24 * 7
export const DEFAULT_DARE_HOURS = 48

export const dareTemplateSchema = z.object({
  id: z.string(),
  category: dareCategorySchema,
  title: z.string(),
  description: z.string(),
})
export type DareTemplate = z.infer<typeof dareTemplateSchema>
export const dareTemplateListSchema = z.object({ items: z.array(dareTemplateSchema) })
export const dareTemplateQuerySchema = z.object({ category: dareCategorySchema.optional() })

/** An optional invite: the person or group is notified, but anyone eligible can attempt the challenge. */
const dareInviteSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('USER'), userId: z.string().min(1).max(64) }),
  z.object({ type: z.literal('GROUP'), groupId: z.string().min(1).max(64) }),
])

const customContentSchema = z.object({
  title: z.string().trim().min(3).max(100),
  description: z.string().trim().min(3).max(500),
  category: dareCategorySchema,
})

/** Open challenge: either a template id (the server fills in the text) or custom content. Both go through the dare policy. */
export const createDareRequestSchema = z
  .object({
    invite: dareInviteSchema.optional(),
    expiresInHours: z.number().int().min(MIN_DARE_HOURS).max(MAX_DARE_HOURS).default(DEFAULT_DARE_HOURS),
  })
  .and(
    z.union([
      z.object({ templateId: z.string().min(1).max(64) }).strict(),
      customContentSchema.strict(),
    ]),
  )
export type CreateDareRequest = z.input<typeof createDareRequestSchema>

/** EXPIRED is derived from `expiresAt`; it is never stored. */
export const dareStateSchema = z.enum(['OPEN', 'EXPIRED', 'CANCELED'])
export const dareResponseSchema = z.enum(['ACCEPTED', 'DECLINED'])

export const dareSchema = z.object({
  id: z.string(),
  giver: publicUserSchema,
  /** Who was invited, if anyone. Never limits who can attempt. */
  invite: z
    .discriminatedUnion('type', [
      z.object({ type: z.literal('USER'), user: publicUserSchema }),
      z.object({ type: z.literal('GROUP'), group: z.object({ id: z.string(), name: z.string() }) }),
    ])
    .nullable(),
  title: z.string(),
  description: z.string(),
  category: dareCategorySchema,
  templateId: z.string().nullable(),
  state: dareStateSchema,
  expiresAt: z.iso.datetime(),
  /** Attempts with a posted clip. */
  attemptCount: z.number().int(),
  /** The caller's own private response. Declines are never shown to anyone else. */
  myResponse: dareResponseSchema.nullable(),
  /** Only the giver of a direct invite sees the invitee's answer; never shown for group invites or to anyone else. */
  targetResponse: dareResponseSchema.nullable(),
  /** The caller's own attempt on this dare, if any. */
  myAttemptId: z.string().nullable(),
  createdAt: z.iso.datetime(),
})
export type Dare = z.infer<typeof dareSchema>
export const darePageSchema = pageSchema(dareSchema)

export const dareListQuerySchema = paginationQuerySchema.extend({
  /** `received`: invited to; `sent`: you gave; `open`: every open challenge. */
  role: z.enum(['received', 'sent', 'open']).default('received'),
  /** `active`: open, unexpired and not declined by you. */
  state: z.enum(['active', 'all']).default('active'),
  /** `new`: newest first. `trending`: most clips first, then newest (the cursor is opaque either way). */
  sort: z.enum(['new', 'trending']).default('new'),
})

export const attemptStatusSchema = z.enum([
  'UPLOADING',
  'PROCESSING',
  /** Clip is ready and visible; no giver approval. */
  'POSTED',
  /** Taken down by moderation. */
  'REMOVED',
  'FAILED',
])
export const clipStatusSchema = z.enum(['AWAITING_UPLOAD', 'PROCESSING', 'READY', 'FAILED', 'REJECTED'])

export const posterRequestSchema = z.object({
  contentType: z.enum(['image/jpeg', 'image/webp']),
  bytes: z.number().int().min(1).max(512 * 1024),
})

export const createAttemptRequestSchema = z.object({ poster: posterRequestSchema.optional() })

export const clipSchema = z.object({
  status: clipStatusSchema,
  durationSec: z.number().nullable(),
  /** Short-lived signed playback URLs; only when the clip is READY and the viewer may see it. */
  playback: z
    .object({ hlsUrl: z.url(), thumbnailUrl: z.url(), posterUrl: z.url().nullable(), expiresAt: z.iso.datetime() })
    .nullable(),
  failureCode: z.string().nullable(),
})

export const attemptSchema = z.object({
  id: z.string(),
  dare: z.object({
    id: z.string(),
    title: z.string(),
    category: dareCategorySchema,
    giver: publicUserSchema,
    groupId: z.string().nullable(),
  }),
  user: publicUserSchema,
  status: attemptStatusSchema,
  clip: clipSchema,
  /** Soft AI hint; true only for a confident match. Never affects whether a clip is shown. */
  matchesChallenge: z.boolean(),
  postedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
})
export type Attempt = z.infer<typeof attemptSchema>

const uploadTargetSchema = z.object({
  method: z.enum(['POST', 'PUT']),
  url: z.url(),
  headers: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
})
export const createdAttemptSchema = z.object({
  attempt: attemptSchema,
  upload: z.object({
    /** Cloudflare Stream direct upload: POST multipart form data with a `file` field. */
    video: uploadTargetSchema,
    /** R2 presigned PUT for the optional poster image. */
    poster: uploadTargetSchema.nullable(),
    maxDurationSeconds: z.number().int(),
  }),
})

export const feedQuerySchema = paginationQuerySchema.extend({
  scope: z.enum(['all', 'friends', 'groups']).default('all'),
  groupId: z.string().min(1).max(64).optional(),
})
export const feedPageSchema = pageSchema(attemptSchema)
export const dareAttemptsQuerySchema = paginationQuerySchema

export const streamWebhookSchema = z.object({
  uid: z.string().min(1).max(128),
  readyToStream: z.boolean().optional(),
  duration: z.number().optional(),
  status: z
    .object({
      state: z.string().max(40),
      errorReasonCode: z.string().max(100).optional(),
      errReasonCode: z.string().max(100).optional(),
    })
    .optional(),
})
