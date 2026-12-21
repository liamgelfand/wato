import { z } from 'zod'
import { pageSchema, paginationQuerySchema } from './common.js'
import { publicUserSchema } from './user.js'

export const COMMENT_MAX_LENGTH = 280
export const MESSAGE_MAX_LENGTH = 1000

/** Trimmed, non-empty text without control characters (newlines and tabs are fine). */
const textSchema = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(s), 'Contains invalid characters')

// ---- reactions (public, positive only: there is no downvote) ----
export const reactionTypeSchema = z.enum(['FIRE', 'DEAD', 'WOW', 'W'])
export type ReactionType = z.infer<typeof reactionTypeSchema>

export const setReactionRequestSchema = z.object({ type: reactionTypeSchema })
export const reactionSummarySchema = z.object({
  counts: z.object({
    FIRE: z.number().int().min(0),
    DEAD: z.number().int().min(0),
    WOW: z.number().int().min(0),
    W: z.number().int().min(0),
  }),
  mine: reactionTypeSchema.nullable(),
})
export type ReactionSummary = z.infer<typeof reactionSummarySchema>

// ---- group-only "counts" marks ----
/** `count` is null unless the viewer is an active member of the challenge's group. There is no downvote. */
export const clipCountsSchema = z.object({
  eligible: z.boolean(),
  count: z.number().int().min(0).nullable(),
  mine: z.boolean(),
})
export type ClipCounts = z.infer<typeof clipCountsSchema>

// ---- comments ----
export const createCommentRequestSchema = z.object({ body: textSchema(COMMENT_MAX_LENGTH) })
export const commentSchema = z.object({
  id: z.string(),
  attemptId: z.string(),
  author: publicUserSchema,
  body: z.string(),
  createdAt: z.iso.datetime(),
})
export type Comment = z.infer<typeof commentSchema>
export const commentPageSchema = pageSchema(commentSchema)
export const commentListQuerySchema = paginationQuerySchema

// ---- direct messages (1:1, friends only) ----
export const openThreadRequestSchema = z.object({ userId: z.string().min(1).max(64) })
export const sendMessageRequestSchema = z.object({ body: textSchema(MESSAGE_MAX_LENGTH) })
export const messageSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  senderId: z.string(),
  body: z.string(),
  createdAt: z.iso.datetime(),
})
export type Message = z.infer<typeof messageSchema>
export const messagePageSchema = pageSchema(messageSchema)

export const threadSchema = z.object({
  id: z.string(),
  other: publicUserSchema,
  lastMessage: messageSchema.nullable(),
  unreadCount: z.number().int().min(0),
  lastMessageAt: z.iso.datetime(),
})
export type Thread = z.infer<typeof threadSchema>
export const threadPageSchema = pageSchema(threadSchema)

// ---- realtime (WebSocket at /realtime) ----
/** Authenticate with the same access token as the REST API, as the first message (never in the URL). */
export const realtimeClientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('auth'), token: z.string().min(1).max(4096) }),
  z.object({ type: z.literal('subscribe'), attemptId: z.string().min(1).max(64) }),
  z.object({ type: z.literal('unsubscribe'), attemptId: z.string().min(1).max(64) }),
])
export type RealtimeClientMessage = z.infer<typeof realtimeClientMessageSchema>

export const realtimeServerEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('subscribed'), attemptId: z.string() }),
  z.object({ type: z.literal('unsubscribed'), attemptId: z.string() }),
  z.object({ type: z.literal('error'), code: z.string(), attemptId: z.string().optional() }),
  z.object({ type: z.literal('comment.created'), comment: commentSchema }),
  z.object({ type: z.literal('comment.removed'), attemptId: z.string(), commentId: z.string() }),
  /** Someone reacted; refetch the summary for exact counts. `reaction` is null when one was removed. */
  z.object({ type: z.literal('reaction'), attemptId: z.string(), reaction: reactionTypeSchema.nullable() }),
  z.object({ type: z.literal('dm.message'), message: messageSchema }),
])
export type RealtimeServerEvent = z.infer<typeof realtimeServerEventSchema>

/** WebSocket close codes used by the server. */
export const REALTIME_CLOSE = { UNAUTHENTICATED: 4401, FORBIDDEN: 4403, RATE_LIMITED: 4429, REPLACED: 4409, SESSION_ENDED: 4440 } as const
