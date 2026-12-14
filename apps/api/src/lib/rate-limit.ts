import { Redis } from 'ioredis'
import { AppError } from './errors.js'

export interface RateStore {
  /** Increments the counter for `key` and returns the new count and ms until the window resets. */
  hit(key: string, windowMs: number): Promise<{ count: number; ttlMs: number }>
  close?(): Promise<void>
}

export class MemoryRateStore implements RateStore {
  private readonly entries = new Map<string, { count: number; resetAt: number }>()
  private readonly sweeper: NodeJS.Timeout

  constructor() {
    this.sweeper = setInterval(() => this.sweep(), 60_000)
    this.sweeper.unref()
  }

  async hit(key: string, windowMs: number) {
    const now = Date.now()
    let entry = this.entries.get(key)
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs }
      this.entries.set(key, entry)
    }
    entry.count += 1
    return { count: entry.count, ttlMs: entry.resetAt - now }
  }

  private sweep() {
    const now = Date.now()
    for (const [key, entry] of this.entries) if (entry.resetAt <= now) this.entries.delete(key)
  }

  async close() {
    clearInterval(this.sweeper)
  }
}

export class RedisRateStore implements RateStore {
  constructor(private readonly redis: Redis) {}

  async hit(key: string, windowMs: number) {
    const results = await this.redis
      .multi()
      .incr(key)
      .pexpire(key, windowMs, 'NX')
      .pttl(key)
      .exec()
    const count = Number(results?.[0]?.[1])
    const ttl = Number(results?.[2]?.[1])
    if (!Number.isFinite(count)) throw new Error('redis rate limit failed')
    return { count, ttlMs: ttl > 0 ? ttl : windowMs }
  }

  async close() {
    await this.redis.quit().catch(() => undefined)
  }
}

export function createRateStore(redisUrl: string | undefined): { store: RateStore; redis?: Redis } {
  if (!redisUrl) return { store: new MemoryRateStore() }
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false })
  redis.on('error', () => undefined) // surfaced through hit() failures instead
  return { store: new RedisRateStore(redis), redis }
}

export interface RateRule {
  /** Namespace, e.g. `login-ip`. Keys are `wato:rl:<name>:<subject>`. */
  name: string
  max: number
  windowSec: number
}

export class RateLimiter {
  private readonly fallback = new MemoryRateStore()

  constructor(
    private readonly store: RateStore,
    private readonly onStoreError?: (err: unknown) => void,
  ) {}

  /**
   * Throws 429 when the rule is exceeded. If the shared store (Redis) is down we fall back to a
   * per-process in-memory counter rather than failing open or taking the API down with it.
   */
  async check(rule: RateRule, subject: string): Promise<void> {
    const key = `wato:rl:${rule.name}:${subject}`
    const windowMs = rule.windowSec * 1000
    let result: { count: number; ttlMs: number }
    try {
      result = await this.store.hit(key, windowMs)
    } catch (err) {
      this.onStoreError?.(err)
      result = await this.fallback.hit(key, windowMs)
    }
    if (result.count > rule.max) {
      const retryAfter = Math.max(1, Math.ceil(result.ttlMs / 1000))
      throw new AppError(429, 'RATE_LIMITED', 'Too many requests', undefined, {
        'retry-after': String(retryAfter),
      })
    }
  }

  async close() {
    await this.fallback.close()
    await this.store.close?.()
  }
}
