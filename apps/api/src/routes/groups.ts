import { Prisma } from '@prisma/client'
import {
  createGroupRequestSchema,
  createInviteRequestSchema,
  createdInviteSchema,
  groupMemberPageSchema,
  groupMemberParamsSchema,
  groupPageSchema,
  groupSchema,
  idParamSchema,
  inviteListSchema,
  inviteParamsSchema,
  joinGroupRequestSchema,
  paginationQuerySchema,
  updateGroupRequestSchema,
  updateMemberRoleRequestSchema,
} from '@wato/contracts'
import { randomToken, sha256Hex } from '../lib/crypto.js'
import { conflict, forbidden, notFound } from '../lib/errors.js'
import { pageArgs, toPage } from '../lib/pagination.js'
import type { AppContext, AuthUser, Router } from '../lib/router.js'
import {
  assertCampusAllowed,
  campusAllows,
  groupSelect,
  isAdmin,
  MAX_GROUP_MEMBERS,
  newSlug,
  requireMembership,
  toGroup,
} from '../services/groups.js'
import { publicUserSelect, toPublicUser } from '../services/profile.js'
import { blockedUserIds } from '../services/social.js'

const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'

/** Loads a group the caller may see (member, or a public group open to their campus), else 404. */
async function visibleGroup(ctx: AppContext, user: AuthUser, groupId: string) {
  const group = await ctx.db.group.findUnique({ where: { id: groupId }, select: groupSelect })
  if (!group) throw notFound('Group not found')
  const member = await ctx.db.groupMember.findUnique({
    where: { groupId_userId: { groupId, userId: user.id } },
    select: { role: true, status: true },
  })
  const role = member?.status === 'ACTIVE' ? member.role : null
  if (!role && !(group.privacy === 'PUBLIC' && campusAllows(user, group))) throw notFound('Group not found')
  return { group, role }
}

async function addMember(ctx: AppContext, groupId: string, userId: string): Promise<void> {
  await ctx.db.$transaction(async (tx) => {
    const count = await tx.groupMember.count({ where: { groupId, status: 'ACTIVE' } })
    if (count >= MAX_GROUP_MEMBERS) throw conflict('GROUP_FULL', 'This group is full')
    await tx.groupMember.create({ data: { groupId, userId, role: 'MEMBER' } })
  })
}

export function groupRoutes(r: Router) {
  r.route({
    method: 'POST',
    url: '/groups',
    summary: 'Create a group on your campus (you become OWNER)',
    auth: 'adult',
    limits: [{ name: 'group-create-user', max: 10, windowSec: 3600, by: 'user' }],
    body: createGroupRequestSchema,
    response: groupSchema,
    status: 201,
    async handler({ ctx, user, body }) {
      if (!user.eduVerifiedAt || !user.campusId) {
        throw forbidden('CAMPUS_VERIFICATION_REQUIRED', 'Verify your campus email first')
      }
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const created = await ctx.db.group.create({
            data: {
              name: body.name,
              slug: newSlug(body.name),
              description: body.description ?? null,
              privacy: body.privacy,
              allowCrossCampus: body.allowCrossCampus,
              campusId: user.campusId,
              createdById: user.id,
              members: { create: { userId: user.id, role: 'OWNER' } },
            },
            select: groupSelect,
          })
          return toGroup(created, 'OWNER')
        } catch (err) {
          if (!isUniqueViolation(err)) throw err // slug collision: retry with a new suffix
        }
      }
      throw conflict('SLUG_CONFLICT', 'Please try again')
    },
  })

  r.route({
    method: 'GET',
    url: '/groups',
    summary: 'Groups you belong to (paginated)',
    auth: 'adult',
    query: paginationQuerySchema,
    response: groupPageSchema,
    async handler({ ctx, user, query }) {
      const rows = await ctx.db.groupMember.findMany({
        where: { userId: user.id, status: 'ACTIVE' },
        select: { id: true, role: true, group: { select: groupSelect } },
        orderBy: [{ joinedAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      })
      return toPage(rows, query.limit, (m) => toGroup(m.group, m.role))
    },
  })

  r.route({
    method: 'POST',
    url: '/groups/join',
    summary: 'Join a group with an invite token',
    auth: 'adult',
    limits: [
      { name: 'group-join-user', max: 20, windowSec: 3600, by: 'user' },
      { name: 'group-join-ip', max: 60, windowSec: 3600, by: 'ip' },
    ],
    body: joinGroupRequestSchema,
    response: groupSchema,
    async handler({ ctx, user, body }) {
      const invalid = () => notFound('Invite is invalid or expired')
      const invite = await ctx.db.groupInvite.findUnique({
        where: { tokenHash: sha256Hex(body.token) },
        select: { id: true, groupId: true, expiresAt: true, revokedAt: true, group: { select: groupSelect } },
      })
      if (!invite || invite.revokedAt || invite.expiresAt <= ctx.now()) throw invalid()
      assertCampusAllowed(user, invite.group)

      const existing = await ctx.db.groupMember.findUnique({
        where: { groupId_userId: { groupId: invite.groupId, userId: user.id } },
        select: { role: true, status: true },
      })
      if (existing?.status === 'ACTIVE') return toGroup(invite.group, existing.role)

      await ctx.db.$transaction(async (tx) => {
        // Atomically consume one use; fails when revoked, expired or exhausted (even under races).
        const consumed = await tx.$executeRaw`
          UPDATE "GroupInvite" SET "uses" = "uses" + 1
          WHERE "id" = ${invite.id} AND "revokedAt" IS NULL AND "expiresAt" > ${ctx.now()}
            AND ("maxUses" IS NULL OR "uses" < "maxUses")`
        if (consumed !== 1) throw invalid()
        const count = await tx.groupMember.count({ where: { groupId: invite.groupId, status: 'ACTIVE' } })
        if (count >= MAX_GROUP_MEMBERS) throw conflict('GROUP_FULL', 'This group is full')
        await tx.groupMember.upsert({
          where: { groupId_userId: { groupId: invite.groupId, userId: user.id } },
          create: { groupId: invite.groupId, userId: user.id, role: 'MEMBER' },
          update: { status: 'ACTIVE', role: 'MEMBER' },
        })
      })
      const fresh = await ctx.db.group.findUniqueOrThrow({ where: { id: invite.groupId }, select: groupSelect })
      return toGroup(fresh, 'MEMBER')
    },
  })

  r.route({
    method: 'GET',
    url: '/groups/:id',
    summary: 'Group details (members, or public groups open to your campus)',
    auth: 'adult',
    params: idParamSchema,
    response: groupSchema,
    async handler({ ctx, user, params }) {
      const { group, role } = await visibleGroup(ctx, user, params.id)
      return toGroup(group, role)
    },
  })

  r.route({
    method: 'POST',
    url: '/groups/:id/join',
    summary: 'Join a public group without an invite',
    auth: 'adult',
    limits: [{ name: 'group-join-user', max: 20, windowSec: 3600, by: 'user' }],
    params: idParamSchema,
    response: groupSchema,
    async handler({ ctx, user, params }) {
      const { group, role } = await visibleGroup(ctx, user, params.id)
      if (role) return toGroup(group, role)
      assertCampusAllowed(user, group)
      try {
        await addMember(ctx, group.id, user.id)
      } catch (err) {
        if (!isUniqueViolation(err)) throw err
      }
      const fresh = await ctx.db.group.findUniqueOrThrow({ where: { id: group.id }, select: groupSelect })
      return toGroup(fresh, 'MEMBER')
    },
  })

  r.route({
    method: 'PATCH',
    url: '/groups/:id',
    summary: 'Update a group (ADMIN+; privacy and cross-campus are OWNER only)',
    auth: 'adult',
    params: idParamSchema,
    body: updateGroupRequestSchema,
    response: groupSchema,
    async handler({ ctx, user, params, body }) {
      const member = await requireMembership(ctx.db, params.id, user.id)
      if (!isAdmin(member.role)) throw forbidden('FORBIDDEN', 'Only admins can edit the group')
      if ((body.privacy !== undefined || body.allowCrossCampus !== undefined) && member.role !== 'OWNER') {
        throw forbidden('FORBIDDEN', 'Only the owner can change privacy or campus settings')
      }
      const updated = await ctx.db.group.update({
        where: { id: params.id },
        data: {
          ...(body.name !== undefined && { name: body.name }),
          ...(body.description !== undefined && { description: body.description }),
          ...(body.privacy !== undefined && { privacy: body.privacy }),
          ...(body.allowCrossCampus !== undefined && { allowCrossCampus: body.allowCrossCampus }),
          ...(body.avatarUrl === null && { avatarUrl: null }),
        },
        select: groupSelect,
      })
      return toGroup(updated, member.role)
    },
  })

  r.route({
    method: 'DELETE',
    url: '/groups/:id',
    summary: 'Delete a group (OWNER)',
    auth: 'adult',
    params: idParamSchema,
    status: 204,
    async handler({ ctx, user, params }) {
      const member = await requireMembership(ctx.db, params.id, user.id)
      if (member.role !== 'OWNER') throw forbidden('FORBIDDEN', 'Only the owner can delete the group')
      await ctx.db.group.deleteMany({ where: { id: params.id } })
    },
  })

  r.route({
    method: 'POST',
    url: '/groups/:id/leave',
    summary: 'Leave a group (the owner must transfer ownership first, unless alone)',
    auth: 'adult',
    params: idParamSchema,
    status: 204,
    async handler({ ctx, user, params }) {
      const member = await requireMembership(ctx.db, params.id, user.id)
      if (member.role === 'OWNER') {
        const others = await ctx.db.groupMember.count({
          where: { groupId: params.id, userId: { not: user.id }, status: 'ACTIVE' },
        })
        if (others > 0) throw conflict('OWNER_MUST_TRANSFER', 'Transfer ownership before leaving')
        await ctx.db.group.deleteMany({ where: { id: params.id } })
        return
      }
      await ctx.db.groupMember.deleteMany({ where: { id: member.id } })
    },
  })

  r.route({
    method: 'GET',
    url: '/groups/:id/members',
    summary: 'Members of a group (members only; hides users blocked either way)',
    auth: 'adult',
    params: idParamSchema,
    query: paginationQuerySchema,
    response: groupMemberPageSchema,
    async handler({ ctx, user, params, query }) {
      await requireMembership(ctx.db, params.id, user.id)
      const blocked = await blockedUserIds(ctx.db, user.id)
      const rows = await ctx.db.groupMember.findMany({
        where: { groupId: params.id, status: 'ACTIVE', userId: { notIn: blocked }, user: { deletedAt: null, bannedAt: null } },
        select: { id: true, role: true, joinedAt: true, user: { select: publicUserSelect } },
        orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      })
      return toPage(rows, query.limit, (m) => ({
        user: toPublicUser(m.user),
        role: m.role,
        joinedAt: m.joinedAt.toISOString(),
      }))
    },
  })

  r.route({
    method: 'PATCH',
    url: '/groups/:id/members/:userId',
    summary: 'Promote/demote a member (OWNER). Setting OWNER transfers ownership',
    auth: 'adult',
    params: groupMemberParamsSchema,
    body: updateMemberRoleRequestSchema,
    status: 204,
    async handler({ ctx, user, params, body }) {
      const me = await requireMembership(ctx.db, params.id, user.id)
      if (me.role !== 'OWNER') throw forbidden('FORBIDDEN', 'Only the owner can change roles')
      if (params.userId === user.id) throw forbidden('FORBIDDEN', 'You cannot change your own role')

      await ctx.db.$transaction(async (tx) => {
        const res = await tx.groupMember.updateMany({
          where: { groupId: params.id, userId: params.userId, status: 'ACTIVE', user: { deletedAt: null } },
          data: { role: body.role },
        })
        if (res.count !== 1) throw notFound('Member not found')
        if (body.role === 'OWNER') {
          // Ownership transfer: the previous owner becomes an admin (CAS on still being owner).
          const demoted = await tx.groupMember.updateMany({
            where: { id: me.id, role: 'OWNER' },
            data: { role: 'ADMIN' },
          })
          if (demoted.count !== 1) throw conflict('OWNER_CHANGED', 'Ownership changed, try again')
        }
      })
    },
  })

  r.route({
    method: 'DELETE',
    url: '/groups/:id/members/:userId',
    summary: 'Remove a member (OWNER: anyone else; ADMIN: members only)',
    auth: 'adult',
    params: groupMemberParamsSchema,
    status: 204,
    async handler({ ctx, user, params }) {
      const me = await requireMembership(ctx.db, params.id, user.id)
      if (!isAdmin(me.role)) throw forbidden('FORBIDDEN', 'Only admins can remove members')
      if (params.userId === user.id) throw forbidden('FORBIDDEN', 'Use leave to remove yourself')
      const target = await ctx.db.groupMember.findUnique({
        where: { groupId_userId: { groupId: params.id, userId: params.userId } },
        select: { id: true, role: true },
      })
      if (!target) throw notFound('Member not found')
      if (me.role === 'ADMIN' && target.role !== 'MEMBER') {
        throw forbidden('FORBIDDEN', 'Admins can only remove regular members')
      }
      await ctx.db.groupMember.deleteMany({ where: { id: target.id, role: target.role } })
    },
  })

  r.route({
    method: 'POST',
    url: '/groups/:id/invites',
    summary: 'Create an invite link token (ADMIN+). The token is shown once',
    auth: 'adult',
    limits: [{ name: 'invite-create-user', max: 30, windowSec: 3600, by: 'user' }],
    params: idParamSchema,
    body: createInviteRequestSchema,
    response: createdInviteSchema,
    status: 201,
    async handler({ ctx, user, params, body }) {
      const me = await requireMembership(ctx.db, params.id, user.id)
      if (!isAdmin(me.role)) throw forbidden('FORBIDDEN', 'Only admins can create invites')
      const token = randomToken()
      const invite = await ctx.db.groupInvite.create({
        data: {
          groupId: params.id,
          createdById: user.id,
          tokenHash: sha256Hex(token),
          expiresAt: new Date(ctx.now().getTime() + body.expiresInHours * 3600 * 1000),
          maxUses: body.maxUses ?? null,
        },
      })
      return {
        id: invite.id,
        token,
        expiresAt: invite.expiresAt.toISOString(),
        maxUses: invite.maxUses,
        uses: invite.uses,
        createdAt: invite.createdAt.toISOString(),
      }
    },
  })

  r.route({
    method: 'GET',
    url: '/groups/:id/invites',
    summary: 'Active invites (ADMIN+); tokens are never returned again',
    auth: 'adult',
    params: idParamSchema,
    response: inviteListSchema,
    async handler({ ctx, user, params }) {
      const me = await requireMembership(ctx.db, params.id, user.id)
      if (!isAdmin(me.role)) throw forbidden('FORBIDDEN', 'Only admins can view invites')
      const rows = await ctx.db.groupInvite.findMany({
        where: { groupId: params.id, revokedAt: null, expiresAt: { gt: ctx.now() } },
        orderBy: { createdAt: 'desc' },
        take: 50,
      })
      return {
        items: rows.map((i) => ({
          id: i.id,
          expiresAt: i.expiresAt.toISOString(),
          maxUses: i.maxUses,
          uses: i.uses,
          createdAt: i.createdAt.toISOString(),
        })),
      }
    },
  })

  r.route({
    method: 'DELETE',
    url: '/groups/:id/invites/:inviteId',
    summary: 'Revoke an invite (ADMIN+)',
    auth: 'adult',
    params: inviteParamsSchema,
    status: 204,
    async handler({ ctx, user, params }) {
      const me = await requireMembership(ctx.db, params.id, user.id)
      if (!isAdmin(me.role)) throw forbidden('FORBIDDEN', 'Only admins can revoke invites')
      // Scoped by group so an invite id from another group cannot be revoked through this one.
      const res = await ctx.db.groupInvite.updateMany({
        where: { id: params.inviteId, groupId: params.id, revokedAt: null },
        data: { revokedAt: ctx.now() },
      })
      if (res.count !== 1) throw notFound('Invite not found')
    },
  })
}
