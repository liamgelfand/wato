import { randomUUID } from 'node:crypto'
import type { TokenResponse } from '@wato/contracts'
import { randomToken, sha256Hex } from '../lib/crypto.js'
import { unauthorized } from '../lib/errors.js'
import type { AppContext } from '../lib/router.js'
import { loadSelfProfile } from './profile.js'

export interface SessionMeta {
  deviceName?: string | undefined
  userAgent?: string | undefined
}

const clip = (v: string | undefined, max: number) => (v ? v.slice(0, max) : null)

function refreshExpiry(ctx: AppContext): Date {
  return new Date(ctx.now().getTime() + ctx.env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000)
}

async function respond(ctx: AppContext, userId: string, familyId: string, refreshToken: string): Promise<TokenResponse> {
  return {
    accessToken: await ctx.tokens.sign({ userId, sessionId: familyId }),
    refreshToken,
    expiresIn: ctx.tokens.ttlSec,
    user: await loadSelfProfile(ctx, userId),
  }
}

/** Starts a new session (a new refresh-token family). */
export async function startSession(ctx: AppContext, userId: string, meta: SessionMeta): Promise<TokenResponse> {
  const familyId = randomUUID()
  const refreshToken = randomToken()
  await ctx.db.mobileRefreshToken.create({
    data: {
      userId,
      familyId,
      tokenHash: sha256Hex(refreshToken),
      expiresAt: refreshExpiry(ctx),
      deviceName: clip(meta.deviceName, 100),
      userAgent: clip(meta.userAgent, 255),
      lastUsedAt: ctx.now(),
    },
  })
  return respond(ctx, userId, familyId, refreshToken)
}

export async function revokeFamily(ctx: AppContext, userId: string, familyId: string): Promise<number> {
  const res = await ctx.db.mobileRefreshToken.updateMany({
    where: { userId, familyId, revokedAt: null },
    data: { revokedAt: ctx.now() },
  })
  return res.count
}

export async function revokeAllSessions(ctx: AppContext, userId: string): Promise<void> {
  await ctx.db.mobileRefreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: ctx.now() },
  })
}

/**
 * Single-use rotation. Presenting a token that was already used (or lost a rotation race) is
 * treated as theft: the whole family is revoked, so neither the thief nor the owner can continue.
 */
export async function rotateSession(
  ctx: AppContext,
  rawToken: string,
  meta: SessionMeta,
  log: { warn: (obj: object, msg: string) => void },
): Promise<TokenResponse> {
  const invalid = () => unauthorized('INVALID_REFRESH_TOKEN', 'Invalid refresh token')
  const record = await ctx.db.mobileRefreshToken.findUnique({ where: { tokenHash: sha256Hex(rawToken) } })
  if (!record || record.revokedAt) throw invalid()

  const familyId = record.familyId ?? record.id
  if (record.usedAt) {
    await revokeFamily(ctx, record.userId, familyId)
    log.warn({ userId: record.userId, familyId }, 'refresh token reuse detected; session family revoked')
    throw invalid()
  }
  if (record.expiresAt <= ctx.now()) throw invalid()

  const claimed = await ctx.db.mobileRefreshToken.updateMany({
    where: { id: record.id, usedAt: null, revokedAt: null },
    data: { usedAt: ctx.now(), familyId },
  })
  if (claimed.count !== 1) {
    await revokeFamily(ctx, record.userId, familyId)
    log.warn({ userId: record.userId, familyId }, 'concurrent refresh detected; session family revoked')
    throw invalid()
  }

  const owner = await ctx.db.user.findFirst({ where: { id: record.userId, deletedAt: null }, select: { id: true } })
  if (!owner) {
    await revokeFamily(ctx, record.userId, familyId)
    throw invalid()
  }

  const refreshToken = randomToken()
  await ctx.db.mobileRefreshToken.create({
    data: {
      userId: record.userId,
      familyId,
      tokenHash: sha256Hex(refreshToken),
      // Absolute lifetime is per rotation; the family dies when it is idle for REFRESH_TOKEN_TTL_DAYS.
      expiresAt: refreshExpiry(ctx),
      deviceName: record.deviceName,
      userAgent: clip(meta.userAgent, 255) ?? record.userAgent,
      lastUsedAt: ctx.now(),
    },
  })
  // A losing concurrent request may have revoked the family after our claim but before this insert, in
  // which case the new token missed that revocation. The claimed row is in the family, so if it is now
  // revoked, finish the job (revoking the new token too) instead of handing out a live token.
  const claimedRow = await ctx.db.mobileRefreshToken.findUnique({ where: { id: record.id }, select: { revokedAt: true } })
  if (!claimedRow || claimedRow.revokedAt) {
    await revokeFamily(ctx, record.userId, familyId)
    log.warn({ userId: record.userId, familyId }, 'family revoked during rotation; new token revoked')
    throw invalid()
  }
  return respond(ctx, record.userId, familyId, refreshToken)
}
