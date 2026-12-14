import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'

export const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex')

/** 256-bit URL-safe random token (refresh tokens, invite tokens). Store only `sha256Hex(token)`. */
export const randomToken = () => randomBytes(32).toString('base64url')

export const generateCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0')

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

/** Short, non-reversible handle for rate-limit keys and logs, so no email lands in Redis or logs. */
export const subjectKey = (value: string) => sha256Hex(value.trim().toLowerCase()).slice(0, 24)

/** a***@example.edu — for log lines only. */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@')
  return `${local.slice(0, 1)}***@${domain}`
}

export function hmacCode(secret: string, scope: string, code: string): string {
  return createHmac('sha256', secret).update(`${scope}:${code}`).digest('hex')
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase()
