import type { VerificationPurpose } from '@prisma/client'
import { generateCode, hmacCode, normalizeEmail, safeEqual } from '../lib/crypto.js'
import type { AppContext } from '../lib/router.js'

export const MAX_CODE_ATTEMPTS = 5
const CODE_TTL_MS = 15 * 60 * 1000
const RESEND_COOLDOWN_MS = 60 * 1000

const scope = (userId: string, purpose: VerificationPurpose, email: string) =>
  `${userId}:${purpose}:${normalizeEmail(email)}`

const SUBJECTS: Record<VerificationPurpose, string> = {
  EMAIL_VERIFY: 'Verify your Wato email',
  EDU_VERIFY: 'Verify your campus email',
  PASSWORD_RESET: 'Reset your Wato password',
  ACCOUNT_DELETE: 'Confirm deleting your Wato account',
}

/** True while a code was sent to this address within the resend cooldown. */
export async function inCooldown(ctx: AppContext, userId: string, purpose: VerificationPurpose, email: string): Promise<boolean> {
  const last = await ctx.db.emailVerification.findFirst({
    where: { userId, purpose, email: normalizeEmail(email) },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  })
  return last !== null && ctx.now().getTime() - last.createdAt.getTime() < RESEND_COOLDOWN_MS
}

/**
 * Creates a code (only an HMAC is stored), invalidates older ones and emails it.
 * Returns false when throttled by the per-address cooldown. Callers must not reveal that to the client.
 */
export async function issueCode(
  ctx: AppContext,
  args: { userId: string; email: string; purpose: VerificationPurpose },
  log: { error: (obj: object, msg: string) => void },
): Promise<boolean> {
  const { userId, purpose } = args
  const email = normalizeEmail(args.email)
  const now = ctx.now()

  const last = await ctx.db.emailVerification.findFirst({
    where: { userId, purpose, email },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  })
  if (last && now.getTime() - last.createdAt.getTime() < RESEND_COOLDOWN_MS) return false

  const code = generateCode()
  await ctx.db.$transaction([
    ctx.db.emailVerification.updateMany({
      where: { userId, purpose, consumedAt: null },
      data: { consumedAt: now },
    }),
    ctx.db.emailVerification.create({
      data: {
        userId,
        email,
        purpose,
        codeHash: hmacCode(ctx.env.CODE_HASH_SECRET, scope(userId, purpose, email), code),
        expiresAt: new Date(now.getTime() + CODE_TTL_MS),
      },
    }),
  ])

  // Not awaited: response time must not depend on whether an address could be emailed.
  ctx.email
    .send({
      to: email,
      subject: SUBJECTS[purpose],
      text: `Your Wato code is ${code}. It expires in 15 minutes. If you did not request it, ignore this email.`,
    })
    .catch((err: unknown) => log.error({ err, purpose }, 'failed to send verification email'))
  return true
}

/** Sends a plain notice (no code), e.g. "you already have an account". */
export function sendNotice(
  ctx: AppContext,
  to: string,
  subject: string,
  text: string,
  log: { error: (obj: object, msg: string) => void },
): void {
  ctx.email.send({ to, subject, text }).catch((err: unknown) => log.error({ err }, 'failed to send notice email'))
}

/**
 * Checks a code with an attempt budget. The attempt counter is incremented atomically *before*
 * comparing, so parallel guesses cannot exceed MAX_CODE_ATTEMPTS. Consumes the code on success.
 */
export async function checkCode(
  ctx: AppContext,
  args: { userId: string | null; email: string; purpose: VerificationPurpose; code: string },
): Promise<boolean> {
  const now = ctx.now()
  const email = normalizeEmail(args.email)
  const record = args.userId
    ? await ctx.db.emailVerification.findFirst({
        where: { userId: args.userId, purpose: args.purpose, email, consumedAt: null, expiresAt: { gt: now } },
        orderBy: { createdAt: 'desc' },
      })
    : null

  const expected = hmacCode(ctx.env.CODE_HASH_SECRET, scope(args.userId ?? 'none', args.purpose, email), args.code)
  if (!record) {
    safeEqual(expected, expected) // keep the no-record path shaped like the real one
    return false
  }

  const claimed = await ctx.db.emailVerification.updateMany({
    where: { id: record.id, consumedAt: null, attempts: { lt: MAX_CODE_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  })
  if (claimed.count !== 1) return false
  if (!safeEqual(expected, record.codeHash)) return false

  const consumed = await ctx.db.emailVerification.updateMany({
    where: { id: record.id, consumedAt: null },
    data: { consumedAt: now },
  })
  return consumed.count === 1
}
