import { z } from 'zod'
import { pageSchema } from './common.js'
import { campusSummarySchema, publicUserSchema } from './user.js'

export const groupRoleSchema = z.enum(['OWNER', 'ADMIN', 'MEMBER'])
export type GroupRole = z.infer<typeof groupRoleSchema>
export const groupPrivacySchema = z.enum(['PRIVATE', 'PUBLIC'])

export const createGroupRequestSchema = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(280).optional(),
  privacy: groupPrivacySchema.default('PRIVATE'),
  allowCrossCampus: z.boolean().default(false),
})

export const updateGroupRequestSchema = z
  .object({
    name: z.string().trim().min(2).max(60),
    description: z.string().trim().max(280).nullable(),
    privacy: groupPrivacySchema,
    allowCrossCampus: z.boolean(),
    avatarUrl: z.null(),
  })
  .partial()
  .strict()

export const groupSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  avatarUrl: z.url().nullable(),
  privacy: groupPrivacySchema,
  allowCrossCampus: z.boolean(),
  campus: campusSummarySchema,
  memberCount: z.number().int().nonnegative(),
  /** The caller's role; null for non-members viewing a public group. */
  myRole: groupRoleSchema.nullable(),
  createdAt: z.iso.datetime(),
})
export type Group = z.infer<typeof groupSchema>
export const groupPageSchema = pageSchema(groupSchema)

export const groupMemberSchema = z.object({
  user: publicUserSchema,
  role: groupRoleSchema,
  joinedAt: z.iso.datetime(),
})
export const groupMemberPageSchema = pageSchema(groupMemberSchema)

export const groupMemberParamsSchema = z.object({
  id: z.string().min(1).max(64),
  userId: z.string().min(1).max(64),
})
export const updateMemberRoleRequestSchema = z.object({ role: groupRoleSchema })

export const createInviteRequestSchema = z.object({
  expiresInHours: z.number().int().min(1).max(24 * 30).default(72),
  maxUses: z.number().int().min(1).max(100).optional(),
})
export const inviteSchema = z.object({
  id: z.string(),
  expiresAt: z.iso.datetime(),
  maxUses: z.number().int().nullable(),
  uses: z.number().int(),
  createdAt: z.iso.datetime(),
})
/** The raw token is returned exactly once, at creation. */
export const createdInviteSchema = inviteSchema.extend({ token: z.string() })
export const inviteListSchema = z.object({ items: z.array(inviteSchema) })
export const inviteParamsSchema = z.object({
  id: z.string().min(1).max(64),
  inviteId: z.string().min(1).max(64),
})
export const joinGroupRequestSchema = z.object({ token: z.string().min(16).max(128) })
