import { z } from 'zod'
import { pageSchema, paginationQuerySchema, usernameSchema } from './common.js'
import { publicUserSchema } from './user.js'

export const sendFriendRequestSchema = z.object({ username: usernameSchema })

export const friendRequestSchema = z.object({
  id: z.string(),
  status: z.enum(['PENDING', 'ACCEPTED']),
  direction: z.enum(['INCOMING', 'OUTGOING']),
  user: publicUserSchema,
  createdAt: z.iso.datetime(),
})
export type FriendRequest = z.infer<typeof friendRequestSchema>

export const friendRequestListQuerySchema = paginationQuerySchema.extend({
  direction: z.enum(['incoming', 'outgoing']).default('incoming'),
})
export const friendRequestPageSchema = pageSchema(friendRequestSchema)

export const friendSchema = z.object({
  friendshipId: z.string(),
  user: publicUserSchema,
  since: z.iso.datetime(),
})
export const friendPageSchema = pageSchema(friendSchema)

export const blockSchema = z.object({
  user: publicUserSchema,
  createdAt: z.iso.datetime(),
})
export const blockPageSchema = pageSchema(blockSchema)
export const blockRequestSchema = z.object({ userId: z.string().min(1).max(64) })
export const userIdParamSchema = z.object({ userId: z.string().min(1).max(64) })
