import {
  acceptedResponseSchema,
  attemptSchema,
  commentPageSchema,
  commentSchema,
  blockPageSchema,
  blockSchema,
  createdAttemptSchema,
  createdInviteSchema,
  darePageSchema,
  dareSchema,
  dareTemplateListSchema,
  feedPageSchema,
  followPageSchema,
  followStateSchema,
  friendPageSchema,
  friendRequestPageSchema,
  friendRequestSchema,
  friendSchema,
  groupMemberPageSchema,
  groupPageSchema,
  groupSchema,
  inviteListSchema,
  messagePageSchema,
  messageSchema,
  reactionSummarySchema,
  clipCountsSchema,
  reportReceiptSchema,
  threadPageSchema,
  threadSchema,
  publicProfileSchema,
  registerResponseSchema,
  selfProfileSchema,
  sessionListSchema,
  tokenResponseSchema,
  usernameAvailabilityResponseSchema,
  userSearchResponseSchema,
  type CreateDareRequest,
  type DareCategory,
  type GroupRole,
  type LoginRequest,
  type ReactionType,
  type SafetyReason,
  type SafetyTargetType,
  type RegisterRequest,
  type SocialLoginRequest,
  type UpdateProfileRequest,
} from '@wato/contracts'
import type { ApiClient, Parser } from './client'

type Infer<S extends Parser<unknown>> = ReturnType<S['parse']>

export type TokenResponse = Infer<typeof tokenResponseSchema>
export type SelfProfile = Infer<typeof selfProfileSchema>
export type PublicProfile = Infer<typeof publicProfileSchema>
export type PublicUser = Infer<typeof userSearchResponseSchema>['items'][number]
export type FollowEntry = Infer<typeof followPageSchema>['items'][number]
export type Friend = Infer<typeof friendSchema>
export type FriendRequest = Infer<typeof friendRequestSchema>
export type Block = Infer<typeof blockSchema>
export type Group = Infer<typeof groupSchema>
export type GroupMember = Infer<typeof groupMemberPageSchema>['items'][number]
export type Invite = Infer<typeof inviteListSchema>['items'][number]
export type CreatedInvite = Infer<typeof createdInviteSchema>
export type Dare = Infer<typeof dareSchema>
export type DareTemplate = Infer<typeof dareTemplateListSchema>['items'][number]
export type Attempt = Infer<typeof attemptSchema>
export type CreatedAttempt = Infer<typeof createdAttemptSchema>
export type Comment = Infer<typeof commentSchema>
export type DmMessage = Infer<typeof messageSchema>
export type DmThread = Infer<typeof threadSchema>
export type ReactionSummary = Infer<typeof reactionSummarySchema>
export type ClipCounts = Infer<typeof clipCountsSchema>
export type { ReactionType }
export type Page<T> = { items: T[]; nextCursor: string | null }
export type CreateGroupInput = {
  name: string
  description?: string
  privacy?: 'PRIVATE' | 'PUBLIC'
  allowCrossCampus?: boolean
}
export type { CreateDareRequest, DareCategory, GroupRole }
export type FeedScope = 'all' | 'friends' | 'groups'

const seg = encodeURIComponent

/** One function per route in docs/API-V2.md. Request bodies are validated server-side against @wato/contracts. */
export function createEndpoints(api: ApiClient) {
  const page = { limit: 30 }
  return {
    auth: {
      register: (body: RegisterRequest) =>
        api.post('/auth/register', { body, schema: registerResponseSchema, auth: false }),
      verifyEmail: (body: { email: string; code: string; password: string; deviceName?: string }) =>
        api.post('/auth/verify-email', { body, schema: tokenResponseSchema, auth: false }),
      login: (body: LoginRequest) => api.post('/auth/login', { body, schema: tokenResponseSchema, auth: false }),
      apple: (body: SocialLoginRequest) => api.post('/auth/apple', { body, schema: tokenResponseSchema, auth: false }),
      google: (body: SocialLoginRequest) =>
        api.post('/auth/google', { body, schema: tokenResponseSchema, auth: false }),
      refresh: (refreshToken: string) =>
        api.post('/auth/refresh', { body: { refreshToken }, schema: tokenResponseSchema, auth: false }),
      logout: () => api.post('/auth/logout'),
      logoutAll: () => api.post('/auth/logout-all'),
      sessions: () => api.get('/auth/sessions', { schema: sessionListSchema }),
      revokeSession: (id: string) => api.delete(`/auth/sessions/${seg(id)}`),
      eduSend: (email: string) => api.post('/auth/edu/send', { body: { email }, schema: acceptedResponseSchema }),
      eduVerify: (email: string, code: string) => api.post('/auth/edu/verify', { body: { email, code } }),
      passwordForgot: (email: string) =>
        api.post('/auth/password/forgot', { body: { email }, schema: acceptedResponseSchema, auth: false }),
      passwordReset: (body: { email: string; code: string; newPassword: string }) =>
        api.post('/auth/password/reset', { body, auth: false }),
    },
    users: {
      me: () => api.get('/users/me', { schema: selfProfileSchema }),
      updateMe: (body: UpdateProfileRequest) => api.patch('/users/me', { body, schema: selfProfileSchema }),
      requestDeleteCode: () => api.post('/users/me/delete-code', { schema: acceptedResponseSchema }),
      deleteAccount: (body: { code: string; password?: string }) => api.delete('/users/me', { body }),
      confirmAge: (dateOfBirth: string) => api.post('/users/me/age', { body: { dateOfBirth } }),
      usernameAvailable: (username: string, signal?: AbortSignal) =>
        api.get('/users/username-available', {
          query: { username },
          schema: usernameAvailabilityResponseSchema,
          signal,
        }),
      byUsername: (username: string) => api.get(`/users/${seg(username)}`, { schema: publicProfileSchema }),
      followers: (username: string, cursor?: string): Promise<Page<FollowEntry>> =>
        api.get(`/users/${seg(username)}/followers`, { query: { ...page, cursor }, schema: followPageSchema }),
      following: (username: string, cursor?: string): Promise<Page<FollowEntry>> =>
        api.get(`/users/${seg(username)}/following`, { query: { ...page, cursor }, schema: followPageSchema }),
      clips: (username: string, cursor?: string): Promise<Page<Attempt>> =>
        api.get(`/users/${seg(username)}/attempts`, { query: { limit: 24, cursor }, schema: feedPageSchema }),
      follow: (username: string) => api.put(`/users/${seg(username)}/follow`, { schema: followStateSchema }),
      unfollow: (username: string) => api.delete(`/users/${seg(username)}/follow`, { schema: followStateSchema }),
    },
    friends: {
      list: (cursor?: string): Promise<Page<Friend>> =>
        api.get('/friends', { query: { ...page, cursor }, schema: friendPageSchema }),
      search: (q: string, signal?: AbortSignal) =>
        api.get('/friends/search', { query: { q, limit: 20 }, schema: userSearchResponseSchema, signal }),
      requests: (direction: 'incoming' | 'outgoing', cursor?: string): Promise<Page<FriendRequest>> =>
        api.get('/friends/requests', { query: { ...page, direction, cursor }, schema: friendRequestPageSchema }),
      sendRequest: (username: string) =>
        api.post('/friends/requests', { body: { username }, schema: friendRequestSchema }),
      accept: (id: string) => api.post(`/friends/requests/${seg(id)}/accept`, { schema: friendSchema }),
      decline: (id: string) => api.post(`/friends/requests/${seg(id)}/decline`),
      cancel: (id: string) => api.delete(`/friends/requests/${seg(id)}`),
      remove: (friendshipId: string) => api.delete(`/friends/${seg(friendshipId)}`),
    },
    blocks: {
      list: (cursor?: string): Promise<Page<Block>> =>
        api.get('/blocks', { query: { ...page, cursor }, schema: blockPageSchema }),
      block: (userId: string) => api.post('/blocks', { body: { userId }, schema: blockSchema }),
      unblock: (userId: string) => api.delete(`/blocks/${seg(userId)}`),
    },
    groups: {
      create: (body: CreateGroupInput) => api.post('/groups', { body, schema: groupSchema }),
      list: (cursor?: string): Promise<Page<Group>> =>
        api.get('/groups', { query: { ...page, cursor }, schema: groupPageSchema }),
      get: (id: string) => api.get(`/groups/${seg(id)}`, { schema: groupSchema }),
      joinWithToken: (token: string) => api.post('/groups/join', { body: { token }, schema: groupSchema }),
      joinPublic: (id: string) => api.post(`/groups/${seg(id)}/join`, { schema: groupSchema }),
      leave: (id: string) => api.post(`/groups/${seg(id)}/leave`),
      remove: (id: string) => api.delete(`/groups/${seg(id)}`),
      members: (id: string, cursor?: string): Promise<Page<GroupMember>> =>
        api.get(`/groups/${seg(id)}/members`, { query: { ...page, cursor }, schema: groupMemberPageSchema }),
      setRole: (id: string, userId: string, role: GroupRole) =>
        api.patch(`/groups/${seg(id)}/members/${seg(userId)}`, { body: { role } }),
      removeMember: (id: string, userId: string) => api.delete(`/groups/${seg(id)}/members/${seg(userId)}`),
      createInvite: (id: string, body: { expiresInHours?: number; maxUses?: number } = {}) =>
        api.post(`/groups/${seg(id)}/invites`, { body, schema: createdInviteSchema }),
      invites: (id: string) => api.get(`/groups/${seg(id)}/invites`, { schema: inviteListSchema }),
      revokeInvite: (id: string, inviteId: string) => api.delete(`/groups/${seg(id)}/invites/${seg(inviteId)}`),
    },
    dares: {
      templates: (category?: DareCategory) =>
        api.get('/dares/templates', { query: { category }, schema: dareTemplateListSchema }),
      create: (body: CreateDareRequest) => api.post('/dares', { body, schema: dareSchema }),
      list: (
        role: 'received' | 'sent' | 'open',
        cursor?: string,
        state: 'active' | 'all' = 'active',
        sort: 'new' | 'trending' = 'new',
      ): Promise<Page<Dare>> => api.get('/dares', { query: { ...page, role, state, sort, cursor }, schema: darePageSchema }),
      attempts: (id: string, cursor?: string): Promise<Page<Attempt>> =>
        api.get(`/dares/${seg(id)}/attempts`, { query: { ...page, cursor }, schema: feedPageSchema }),
      get: (id: string) => api.get(`/dares/${seg(id)}`, { schema: dareSchema }),
      accept: (id: string) => api.post(`/dares/${seg(id)}/accept`, { schema: dareSchema }),
      decline: (id: string) => api.post(`/dares/${seg(id)}/decline`),
      cancel: (id: string) => api.delete(`/dares/${seg(id)}`),
      startAttempt: (id: string, poster?: { contentType: 'image/jpeg' | 'image/webp'; bytes: number }) =>
        api.post(`/dares/${seg(id)}/attempts`, { body: poster ? { poster } : {}, schema: createdAttemptSchema }),
    },
    attempts: {
      get: (id: string) => api.get(`/attempts/${seg(id)}`, { schema: attemptSchema }),
      uploaded: (id: string) => api.post(`/attempts/${seg(id)}/uploaded`, { schema: attemptSchema }),
      remove: (id: string) => api.delete(`/attempts/${seg(id)}`),
    },
    reactions: {
      get: (attemptId: string) => api.get(`/attempts/${seg(attemptId)}/reactions`, { schema: reactionSummarySchema }),
      set: (attemptId: string, type: ReactionType) =>
        api.put(`/attempts/${seg(attemptId)}/reaction`, { body: { type }, schema: reactionSummarySchema }),
      clear: (attemptId: string) => api.delete(`/attempts/${seg(attemptId)}/reaction`, { schema: reactionSummarySchema }),
    },
    counts: {
      get: (attemptId: string) => api.get(`/attempts/${seg(attemptId)}/counts`, { schema: clipCountsSchema }),
      set: (attemptId: string) => api.put(`/attempts/${seg(attemptId)}/counts`, { schema: clipCountsSchema }),
      clear: (attemptId: string) => api.delete(`/attempts/${seg(attemptId)}/counts`, { schema: clipCountsSchema }),
    },
    comments: {
      list: (attemptId: string, cursor?: string): Promise<Page<Comment>> =>
        api.get(`/attempts/${seg(attemptId)}/comments`, { query: { ...page, cursor }, schema: commentPageSchema }),
      create: (attemptId: string, body: string) =>
        api.post(`/attempts/${seg(attemptId)}/comments`, { body: { body }, schema: commentSchema }),
      remove: (id: string) => api.delete(`/comments/${seg(id)}`),
    },
    dm: {
      open: (userId: string) => api.post('/dm/threads', { body: { userId }, schema: threadSchema }),
      threads: (cursor?: string): Promise<Page<DmThread>> =>
        api.get('/dm/threads', { query: { ...page, cursor }, schema: threadPageSchema }),
      thread: (id: string) => api.get(`/dm/threads/${seg(id)}`, { schema: threadSchema }),
      messages: (id: string, cursor?: string): Promise<Page<DmMessage>> =>
        api.get(`/dm/threads/${seg(id)}/messages`, { query: { ...page, cursor }, schema: messagePageSchema }),
      send: (id: string, body: string) =>
        api.post(`/dm/threads/${seg(id)}/messages`, { body: { body }, schema: messageSchema }),
      markRead: (id: string) => api.post(`/dm/threads/${seg(id)}/read`),
    },
    reports: {
      create: (targetType: SafetyTargetType, targetId: string, reason: SafetyReason) =>
        api.post('/reports', { body: { targetType, targetId, reason }, schema: reportReceiptSchema }),
    },
    feed: {
      list: (scope: FeedScope, cursor?: string, groupId?: string): Promise<Page<Attempt>> =>
        api.get('/feed', { query: { limit: 10, scope, groupId, cursor }, schema: feedPageSchema }),
    },
  }
}

export type Endpoints = ReturnType<typeof createEndpoints>
