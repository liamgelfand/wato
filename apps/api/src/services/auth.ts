import { randomBytes } from 'node:crypto'
import { Prisma } from '@prisma/client'
import type { RegisterRequest, SocialLoginRequest, TokenResponse } from '@wato/contracts'
import { maskEmail, normalizeEmail } from '../lib/crypto.js'
import { AppError, badRequest, conflict, forbidden, unauthorized } from '../lib/errors.js'
import type { AppContext } from '../lib/router.js'
import { applyVerifiedCampusEmail, findCampusByEmail } from './campus.js'
import { checkCode, inCooldown, issueCode, sendNotice } from './codes.js'
import { OidcError, type SocialProvider } from './oidc.js'
import { revokeAllSessions, startSession, type SessionMeta } from './sessions.js'

export const MIN_AGE = 18

type Log = {
  warn: (obj: object, msg: string) => void
  error: (obj: object, msg: string) => void
  info: (obj: object, msg: string) => void
}

/** Whole years between a YYYY-MM-DD birth date and `now` (UTC). */
export function ageOn(dateOfBirth: string, now: Date): number {
  const [y, m, d] = dateOfBirth.split('-').map(Number) as [number, number, number]
  let age = now.getUTCFullYear() - y
  if (now.getUTCMonth() + 1 < m || (now.getUTCMonth() + 1 === m && now.getUTCDate() < d)) age -= 1
  return age
}

/** Throws unless the date is plausible and the person is 18+. Returns the parsed date. */
export function assertAdult(dateOfBirth: string, now: Date): Date {
  const dob = new Date(`${dateOfBirth}T00:00:00.000Z`)
  const age = ageOn(dateOfBirth, now)
  // The round-trip catches dates JS silently rolls over (2000-02-31 -> 2000-03-02).
  if (Number.isNaN(dob.getTime()) || dob.toISOString().slice(0, 10) !== dateOfBirth || dob > now || age > 120) {
    throw badRequest('INVALID_DATE_OF_BIRTH', 'Invalid date of birth')
  }
  if (age < MIN_AGE) throw forbidden('UNDERAGE', `You must be ${MIN_AGE} or older to use Wato`)
  return dob
}

const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'

const invalidCode = () => badRequest('INVALID_CODE', 'Invalid or expired code')

/** A v2 email registration that has not yet proven mailbox ownership. */
async function unverifiedRegistration(ctx: AppContext, email: string) {
  return ctx.db.user.findFirst({
    where: {
      email: { equals: email, mode: 'insensitive' },
      deletedAt: null,
      emailVerifiedAt: null,
      authIdentities: { some: { provider: 'EMAIL', emailVerified: false } },
    },
  })
}

/**
 * Always answers the same way, whether or not the email is already registered. New and
 * not-yet-verified addresses get a verification code; existing accounts get a notice instead.
 */
export async function register(ctx: AppContext, input: RegisterRequest, log: Log): Promise<void> {
  const email = normalizeEmail(input.email)
  const now = ctx.now()
  const dob = assertAdult(input.dateOfBirth, now)
  const passwordHash = await ctx.passwords.hash(input.password)

  const existing = await ctx.db.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } })
  const pending = existing ? await unverifiedRegistration(ctx, email) : null

  // Usernames are public, so reporting a clash does not enumerate accounts.
  const clash = await ctx.db.user.findFirst({
    where: { username: { equals: input.username, mode: 'insensitive' }, NOT: existing ? { id: existing.id } : undefined },
    select: { id: true },
  })
  if (clash) throw conflict('USERNAME_TAKEN', 'That username is taken')

  if (existing && !pending) {
    sendNotice(
      ctx,
      email,
      'Someone tried to sign up with your email',
      'A sign-up was attempted with this email address, but it already has a Wato account. If this was you, log in or reset your password.',
      log,
    )
    return
  }

  // A pending registration keeps its credentials while a code is outstanding (resend cooldown): a
  // repeated request is silently ignored, so it can neither void the owner's code, swap their
  // password/username, nor trigger another email. Once the cooldown has passed the newest
  // registration replaces it (and gets its own fresh code), so a squatter cannot hold an address.
  if (pending && (await inCooldown(ctx, pending.id, 'EMAIL_VERIFY', email))) return

  let userId: string
  try {
    if (pending) {
      // Last registration wins until the mailbox is proven, so a squatter's password cannot survive
      // the real owner signing up.
      await ctx.db.user.update({
        where: { id: pending.id },
        data: { username: input.username, password: passwordHash, dateOfBirth: dob, ageConfirmedAt: now },
      })
      userId = pending.id
    } else {
      const user = await ctx.db.user.create({
        data: {
          email,
          username: input.username,
          password: passwordHash,
          dateOfBirth: dob,
          ageConfirmedAt: now,
          authIdentities: { create: { provider: 'EMAIL', providerSubject: email, email, emailVerified: false } },
        },
      })
      userId = user.id
    }
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('USERNAME_TAKEN', 'That username is taken')
    throw err
  }

  // Replacing a pending registration's credentials also replaces its code (issueCode voids older
  // ones), so an earlier registrant's code can never verify an account holding someone else's password.
  await issueCode(ctx, { userId, email, purpose: 'EMAIL_VERIFY' }, log)
}

export async function verifyEmail(
  ctx: AppContext,
  input: { email: string; code: string; password: string },
  meta: SessionMeta,
  log: Log,
): Promise<TokenResponse> {
  const email = normalizeEmail(input.email)
  const user = await unverifiedRegistration(ctx, email)
  // The code proves the mailbox, the password proves this is the registration the owner made: a
  // code for one registration can never activate credentials someone else submitted. The password
  // is checked first so a wrong password does not burn the (single-use) code.
  const passwordOk = await ctx.passwords.verify(input.password, user?.password)
  if (!user || !passwordOk) {
    await checkCode(ctx, { userId: null, email, purpose: 'EMAIL_VERIFY', code: input.code }) // same work either way
    throw invalidCode()
  }
  if (!(await checkCode(ctx, { userId: user.id, email, purpose: 'EMAIL_VERIFY', code: input.code }))) throw invalidCode()

  const now = ctx.now()
  await ctx.db.$transaction([
    ctx.db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: now } }),
    ctx.db.authIdentity.updateMany({
      where: { userId: user.id, provider: 'EMAIL', providerSubject: email },
      data: { emailVerified: true },
    }),
  ])
  await applyVerifiedCampusEmail(ctx.db, user.id, email, now)
  log.info({ userId: user.id }, 'email verified')
  return startSession(ctx, user.id, meta)
}

export async function login(
  ctx: AppContext,
  input: { email: string; password: string },
  meta: SessionMeta,
): Promise<TokenResponse> {
  const email = normalizeEmail(input.email)
  const user = await ctx.db.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' }, deletedAt: null },
    include: { authIdentities: { where: { provider: 'EMAIL' }, select: { emailVerified: true } } },
  })
  const ok = await ctx.passwords.verify(input.password, user?.password)
  if (!user || !ok) throw unauthorized('INVALID_CREDENTIALS', 'Invalid email or password')

  // Only reached with the right password, so this leaks nothing to a guesser.
  if (!user.emailVerifiedAt && user.authIdentities.some((i) => !i.emailVerified)) {
    throw forbidden('EMAIL_NOT_VERIFIED', 'Verify your email to log in')
  }

  if (user.password && ctx.passwords.needsRehash(user.password)) {
    const upgraded = await ctx.passwords.hash(input.password)
    await ctx.db.user.update({ where: { id: user.id }, data: { password: upgraded } }).catch(() => undefined)
  }
  return startSession(ctx, user.id, meta)
}

const sanitizeUsername = (seed: string) => seed.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 20)

async function generateUsername(ctx: AppContext, email: string | null): Promise<string> {
  const base = sanitizeUsername(email?.split('@')[0] ?? '') || 'wato'
  for (let i = 0; i < 5; i++) {
    const candidate = `${base.length >= 3 ? base : `${base}_user`}_${randomBytes(3).toString('hex')}`
    const taken = await ctx.db.user.findFirst({
      where: { username: { equals: candidate, mode: 'insensitive' } },
      select: { id: true },
    })
    if (!taken) return candidate
  }
  throw new AppError(500, 'INTERNAL', 'Something went wrong')
}

export async function socialLogin(
  ctx: AppContext,
  provider: SocialProvider,
  input: SocialLoginRequest,
  meta: SessionMeta,
  log: Log,
): Promise<TokenResponse> {
  let identity
  try {
    identity = await ctx.oidc.verify(provider, input.idToken, input.nonce)
  } catch (err) {
    if (err instanceof OidcError) throw unauthorized('INVALID_ID_TOKEN', 'Could not verify identity token')
    throw err
  }
  const now = ctx.now()
  const unavailable = () => unauthorized('ACCOUNT_UNAVAILABLE', 'This account cannot be used to sign in')

  // 1. Known provider identity.
  const known = await ctx.db.authIdentity.findUnique({
    where: { provider_providerSubject: { provider, providerSubject: identity.subject } },
    include: { user: { select: { id: true, deletedAt: true } } },
  })
  if (known) {
    if (known.user.deletedAt) throw unavailable()
    await ctx.db.authIdentity.update({ where: { id: known.id }, data: { lastUsedAt: now } })
    return startSession(ctx, known.user.id, meta)
  }

  // Everything below needs a mailbox the provider vouches for. Unverified emails are never used to
  // link or create accounts.
  if (!identity.email || !identity.emailVerified) {
    throw badRequest('EMAIL_REQUIRED', 'The identity provider did not supply a verified email')
  }
  const email = identity.email

  // 2. Link to an existing account, by verified email only.
  const existing = await ctx.db.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } })
  if (existing) {
    if (existing.deletedAt) throw unavailable()
    await ctx.db.$transaction(async (tx) => {
      await tx.authIdentity.create({
        data: { userId: existing.id, provider, providerSubject: identity.subject, email, emailVerified: true, lastUsedAt: now },
      })
      if (!existing.emailVerifiedAt) {
        // The account's email was never proven (legacy or unverified registration), so whoever
        // registered it may not be the mailbox owner. The provider just proved ownership: take over,
        // drop the unproven password and kill any sessions created with it.
        await tx.user.update({ where: { id: existing.id }, data: { emailVerifiedAt: now, password: null } })
        await tx.authIdentity.updateMany({
          where: { userId: existing.id, provider: 'EMAIL' },
          data: { emailVerified: true },
        })
        await tx.mobileRefreshToken.updateMany({ where: { userId: existing.id, revokedAt: null }, data: { revokedAt: now } })
        log.warn({ userId: existing.id, provider }, 'linked provider to account with unverified email; password cleared')
      }
    })
    await applyVerifiedCampusEmail(ctx.db, existing.id, email, now)
    return startSession(ctx, existing.id, meta)
  }

  // 3. New account: needs the 18+ attestation.
  if (!input.dateOfBirth) throw badRequest('AGE_REQUIRED', 'Date of birth is required to create an account')
  const dob = assertAdult(input.dateOfBirth, now)
  const name = [input.fullName?.givenName, input.fullName?.familyName].filter(Boolean).join(' ') || null

  let userId: string
  try {
    const user = await ctx.db.user.create({
      data: {
        email,
        username: await generateUsername(ctx, identity.isPrivateRelay ? null : email),
        name,
        password: null,
        dateOfBirth: dob,
        ageConfirmedAt: now,
        emailVerifiedAt: now,
        authIdentities: {
          create: { provider, providerSubject: identity.subject, email, emailVerified: true, lastUsedAt: now },
        },
      },
    })
    userId = user.id
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('ACCOUNT_CONFLICT', 'Please try again')
    throw err
  }
  await applyVerifiedCampusEmail(ctx.db, userId, email, now)
  log.info({ userId, provider }, 'account created via social sign-in')
  return startSession(ctx, userId, meta)
}

/** Always silent: whether the address has an account must not be observable. */
export async function forgotPassword(ctx: AppContext, rawEmail: string, log: Log): Promise<void> {
  const email = normalizeEmail(rawEmail)
  const user = await ctx.db.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' }, deletedAt: null },
    select: { id: true, email: true },
  })
  if (!user) return
  await issueCode(ctx, { userId: user.id, email: user.email, purpose: 'PASSWORD_RESET' }, log)
}

export async function resetPassword(
  ctx: AppContext,
  input: { email: string; code: string; newPassword: string },
  log: Log,
): Promise<void> {
  const email = normalizeEmail(input.email)
  const user = await ctx.db.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' }, deletedAt: null },
    select: { id: true, email: true },
  })
  const ok = await checkCode(ctx, { userId: user?.id ?? null, email, purpose: 'PASSWORD_RESET', code: input.code })
  if (!user || !ok) throw invalidCode()

  const now = ctx.now()
  const hash = await ctx.passwords.hash(input.newPassword)
  await ctx.db.$transaction([
    // The code went to the mailbox, so the email is now proven too.
    ctx.db.user.update({
      where: { id: user.id },
      data: { password: hash, emailVerifiedAt: now },
    }),
    ctx.db.authIdentity.updateMany({
      where: { userId: user.id, provider: 'EMAIL' },
      data: { emailVerified: true },
    }),
  ])
  await revokeAllSessions(ctx, user.id)
  log.info({ userId: user.id }, 'password reset')
}

// --- campus (.edu) verification -----------------------------------------------------------------

export async function sendEduCode(ctx: AppContext, userId: string, rawEmail: string, log: Log): Promise<void> {
  const email = normalizeEmail(rawEmail)
  const campus = await findCampusByEmail(ctx.db, email)
  if (!campus) throw badRequest('UNSUPPORTED_EMAIL_DOMAIN', 'That email is not from a supported campus')

  const me = await ctx.db.user.findUniqueOrThrow({ where: { id: userId }, select: { campusId: true } })
  if (me.campusId && me.campusId !== campus.id) {
    throw conflict('CAMPUS_MISMATCH', 'Your account is already verified for a different campus')
  }
  // Generic outcome: if the address belongs to another account the code is simply not sent; the
  // conflict is reported only to someone who proves they own the mailbox (see verifyEduCode).
  const claimed = await ctx.db.authIdentity.findFirst({
    where: { provider: 'EMAIL', providerSubject: email, emailVerified: true, NOT: { userId } },
    select: { id: true },
  })
  if (claimed) {
    log.warn({ userId, email: maskEmail(email) }, 'edu email already claimed by another account')
    return
  }
  await issueCode(ctx, { userId, email, purpose: 'EDU_VERIFY' }, log)
}

export async function verifyEduCode(
  ctx: AppContext,
  userId: string,
  input: { email: string; code: string },
  log: Log,
): Promise<void> {
  const email = normalizeEmail(input.email)
  const campus = await findCampusByEmail(ctx.db, email)
  const ok = await checkCode(ctx, { userId, email, purpose: 'EDU_VERIFY', code: input.code })
  if (!campus || !ok) throw invalidCode()

  const now = ctx.now()
  const me = await ctx.db.user.findUniqueOrThrow({ where: { id: userId }, select: { campusId: true } })
  if (me.campusId && me.campusId !== campus.id) {
    throw conflict('CAMPUS_MISMATCH', 'Your account is already verified for a different campus')
  }

  try {
    await ctx.db.$transaction(async (tx) => {
      const holder = await tx.authIdentity.findUnique({
        where: { provider_providerSubject: { provider: 'EMAIL', providerSubject: email } },
      })
      if (holder && holder.userId !== userId) {
        if (holder.emailVerified) throw conflict('EMAIL_IN_USE', 'That campus email is already linked to another account')
        // An unproven claim loses against someone who just proved the mailbox.
        await tx.authIdentity.delete({ where: { id: holder.id } })
      }
      await tx.authIdentity.upsert({
        where: { provider_providerSubject: { provider: 'EMAIL', providerSubject: email } },
        create: { userId, provider: 'EMAIL', providerSubject: email, email, emailVerified: true },
        update: { emailVerified: true },
      })
      await tx.user.update({ where: { id: userId }, data: { campusId: campus.id, eduVerifiedAt: now } })
    })
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('EMAIL_IN_USE', 'That campus email is already linked to another account')
    throw err
  }
  log.info({ userId, campus: campus.slug }, 'campus email verified')
}
