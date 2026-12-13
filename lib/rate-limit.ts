/**
 * Rate limiting with in-memory fallback and optional Upstash Redis REST API.
 * Set UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN for multi-instance production.
 */

interface RateLimitRecord {
  count: number
  resetTime: number
}

const rateLimitStore = new Map<string, RateLimitRecord>()

if (typeof setInterval !== 'undefined') {
  setInterval(() => {
    const now = Date.now()
    for (const [key, record] of rateLimitStore.entries()) {
      if (now > record.resetTime) {
        rateLimitStore.delete(key)
      }
    }
  }, 60_000)
}

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  reset: number
}

async function upstashRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): Promise<RateLimitResult | null> {
  const url = process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) return null

  const windowSec = Math.ceil(windowMs / 1000)
  const redisKey = `ratelimit:${key}`

  try {
    const response = await fetch(`${url}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify([
        ['INCR', redisKey],
        ['EXPIRE', redisKey, windowSec, 'NX'],
        ['TTL', redisKey],
      ]),
    })

    if (!response.ok) return null

    const results = await response.json()
    const count = results[0]?.result ?? 1
    const ttl = results[2]?.result ?? windowSec
    const reset = Date.now() + ttl * 1000

    return {
      allowed: count <= maxRequests,
      remaining: Math.max(0, maxRequests - count),
      reset,
    }
  } catch {
    return null
  }
}

function memoryRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): RateLimitResult {
  const now = Date.now()
  const record = rateLimitStore.get(key)

  if (!record || now > record.resetTime) {
    const resetTime = now + windowMs
    rateLimitStore.set(key, { count: 1, resetTime })
    return { allowed: true, remaining: maxRequests - 1, reset: resetTime }
  }

  if (record.count >= maxRequests) {
    return { allowed: false, remaining: 0, reset: record.resetTime }
  }

  record.count++
  return {
    allowed: true,
    remaining: maxRequests - record.count,
    reset: record.resetTime,
  }
}

export async function rateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): Promise<RateLimitResult> {
  const upstash = await upstashRateLimit(key, maxRequests, windowMs)
  if (upstash) return upstash
  return memoryRateLimit(key, maxRequests, windowMs)
}

/**
 * Build a namespaced limiter key: `<action>:<subject>`, where `action` names the route/behaviour
 * (e.g. `upload-proof`) and `subject` is the user id, IP or normalised email. Every limiter must
 * use its own action so unrelated routes/users never drain the same bucket.
 */
export function rateLimitKey(action: string, subject: string): string {
  // Strip separators/control chars so a subject can't impersonate another action's namespace
  const safe = subject.replace(/[^\w@.+\-]/g, '_').slice(0, 128)
  return `rl:${action}:${safe}`
}

/** True when rate limiting is switched off (local dev / explicit opt-out). */
export function isRateLimitDisabled(): boolean {
  return process.env.DISABLE_RATE_LIMIT === 'true' || process.env.NODE_ENV === 'development'
}

/**
 * Best-effort client IP, driven by deployment topology (headers are client-controllable):
 *
 * - `TRUSTED_PROXY_HOPS` (default 1): number of proxies in front of the app that each append the
 *   address they saw to `x-forwarded-for`. The client is the Nth entry from the RIGHT, so
 *   entries a client prepends cannot change the key. CDN + load balancer => 2.
 *   `0` = app exposed directly: no header is trustworthy, all requests share the `anonymous` key.
 * - `TRUST_X_REAL_IP=true`: only set when the edge proxy always overwrites `x-real-ip`; otherwise
 *   a client can send its own and mint a new key per request.
 */
export function getClientIp(headers: Pick<Headers, 'get'>): string {
  if (process.env.TRUST_X_REAL_IP === 'true') {
    const real = headers.get('x-real-ip')?.trim()
    if (real) return real
  }

  const parsed = Number.parseInt(process.env.TRUSTED_PROXY_HOPS ?? '1', 10)
  const hops = Number.isNaN(parsed) ? 1 : Math.max(0, parsed)
  if (hops === 0) return 'anonymous'

  const forwarded = headers.get('x-forwarded-for')
  if (forwarded) {
    const parts = forwarded.split(',').map((p) => p.trim()).filter(Boolean)
    if (parts.length > 0) return parts[Math.max(0, parts.length - hops)]
  }
  return 'anonymous'
}

/**
 * Handler-level limiter (keyed by user id / email, so it still applies when the
 * middleware key can be shared or evaded). Returns true if the request may proceed.
 */
export async function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): Promise<boolean> {
  if (isRateLimitDisabled()) return true
  const result = await rateLimit(key, maxRequests, windowMs)
  return result.allowed
}
