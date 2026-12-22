import { z } from 'zod'
import { isoDateSchema, paginationQuerySchema, usernameSchema } from './common.js'

export const userSchema = z.object({
  id: z.string().min(1),
  email: z.email(),
  username: z.string().min(1),
  displayName: z.string().nullable(),
  avatarUrl: z.url().nullable(),
  createdAt: z.iso.datetime(),
})
export type User = z.infer<typeof userSchema>

export const campusSummarySchema = z.object({
  slug: z.string(),
  name: z.string(),
})
export type CampusSummary = z.infer<typeof campusSummarySchema>

/** The authenticated user's own profile (includes private fields). */
export const selfProfileSchema = userSchema.extend({
  bio: z.string().nullable(),
  isPrivate: z.boolean(),
  campus: campusSummarySchema.nullable(),
  emailVerified: z.boolean(),
  eduVerified: z.boolean(),
  ageConfirmed: z.boolean(),
  hasPassword: z.boolean(),
})
export type SelfProfile = z.infer<typeof selfProfileSchema>

/** What other users may see. Never contains email. */
export const publicUserSchema = z.object({
  id: z.string(),
  username: z.string(),
  displayName: z.string().nullable(),
  avatarUrl: z.url().nullable(),
})
export type PublicUser = z.infer<typeof publicUserSchema>

export const friendshipStateSchema = z.enum(['NONE', 'FRIENDS', 'REQUEST_SENT', 'REQUEST_RECEIVED'])
export type FriendshipState = z.infer<typeof friendshipStateSchema>

export const profileCountsSchema = z.object({
  posts: z.number().int().nonnegative(),
  followers: z.number().int().nonnegative(),
  following: z.number().int().nonnegative(),
})
export type ProfileCounts = z.infer<typeof profileCountsSchema>

export const publicProfileSchema = publicUserSchema.extend({
  isPrivate: z.boolean(),
  /** Hidden (null) when the profile is private and the viewer is not a friend. */
  bio: z.string().nullable(),
  campus: campusSummarySchema.nullable(),
  friendship: friendshipStateSchema,
  isSelf: z.boolean(),
  /** The viewer follows this user. */
  isFollowing: z.boolean(),
  followsYou: z.boolean(),
  counts: profileCountsSchema,
  /** Current activity streak in days; null when unknown. */
  streak: z.number().int().nonnegative().nullable(),
})
export type PublicProfile = z.infer<typeof publicProfileSchema>

export const updateProfileRequestSchema = z
  .object({
    username: usernameSchema,
    displayName: z.string().trim().min(1).max(60).nullable(),
    bio: z.string().trim().max(280).nullable(),
    isPrivate: z.boolean(),
    /** Only `null` (remove avatar) is accepted until presigned uploads exist. */
    avatarUrl: z.null(),
  })
  .partial()
  .strict()
export type UpdateProfileRequest = z.infer<typeof updateProfileRequestSchema>

export const usernameAvailabilityQuerySchema = z.object({ username: usernameSchema })
export const usernameAvailabilityResponseSchema = z.object({ available: z.boolean() })

export const confirmAgeRequestSchema = z.object({ dateOfBirth: isoDateSchema })

export const deleteAccountRequestSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
  /** Required when the account has a password. */
  password: z.string().min(1).max(256).optional(),
})

export const userSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(30),
  limit: paginationQuerySchema.shape.limit,
})
export const userSearchResponseSchema = z.object({ items: z.array(publicUserSchema) })

export const avatarUploadResponseSchema = z.object({
  uploadUrl: z.url(),
  expiresAt: z.iso.datetime(),
})

/** A row in a followers/following list, with the viewer's own follow state for that user. */
export const followEntrySchema = z.object({
  user: publicUserSchema,
  isFollowing: z.boolean(),
  isSelf: z.boolean(),
  followedAt: z.iso.datetime(),
})
export type FollowEntry = z.infer<typeof followEntrySchema>
export const followPageSchema = z.object({ items: z.array(followEntrySchema), nextCursor: z.string().nullable() })

export const followStateSchema = z.object({ isFollowing: z.boolean(), followers: z.number().int().nonnegative() })
export const usernameParamSchema = z.object({ username: usernameSchema })
