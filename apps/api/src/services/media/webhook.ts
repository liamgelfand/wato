import { createHmac } from 'node:crypto'
import { safeEqual } from '../../lib/crypto.js'

/** Replay window for the timestamp in the signature header. */
export const WEBHOOK_TOLERANCE_SEC = 300

/**
 * Cloudflare Stream signs webhooks as `Webhook-Signature: time=<unix>,sig1=<hex>` where
 * sig1 = HMAC-SHA256(secret, `${time}.${rawBody}`).
 */
export function signWebhook(secret: string, rawBody: string, timeSec: number): string {
  const sig = createHmac('sha256', secret).update(`${timeSec}.${rawBody}`).digest('hex')
  return `time=${timeSec},sig1=${sig}`
}

export function verifyWebhook(opts: { secret: string; header: string | undefined; rawBody: string; now: Date }): boolean {
  if (!opts.header || opts.header.length > 512) return false
  const parts = Object.fromEntries(
    opts.header.split(',').map((p) => {
      const i = p.indexOf('=')
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()]
    }),
  )
  const time = Number(parts.time)
  const sig = parts.sig1
  if (!Number.isInteger(time) || !sig) return false
  if (Math.abs(opts.now.getTime() / 1000 - time) > WEBHOOK_TOLERANCE_SEC) return false
  const expected = createHmac('sha256', opts.secret).update(`${time}.${opts.rawBody}`).digest('hex')
  return safeEqual(sig, expected)
}
