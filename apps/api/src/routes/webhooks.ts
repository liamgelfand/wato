import { streamWebhookSchema } from '@wato/contracts'
import { AppError } from '../lib/errors.js'
import type { Router } from '../lib/router.js'
import { applyVideoEvent } from '../services/video-events.js'
import { verifyWebhook } from '../services/media/webhook.js'

export function webhookRoutes(r: Router) {
  r.route({
    method: 'POST',
    url: '/webhooks/stream',
    summary: 'Cloudflare Stream webhook (HMAC signature verified; replays outside 5 minutes rejected)',
    auth: 'public',
    limits: [{ name: 'webhook-stream-ip', max: 600, windowSec: 60, by: 'ip' }],
    status: 204,
    async handler({ ctx, req }) {
      const secret = ctx.env.STREAM_WEBHOOK_SECRET
      if (!secret) throw new AppError(503, 'WEBHOOK_NOT_CONFIGURED', 'Webhook is not configured')
      const header = req.headers['webhook-signature']
      const ok = verifyWebhook({
        secret,
        header: typeof header === 'string' ? header : undefined,
        rawBody: req.rawBody ?? '',
        now: ctx.now(),
      })
      if (!ok) throw new AppError(401, 'INVALID_SIGNATURE', 'Invalid signature')
      const event = streamWebhookSchema.parse(req.body)
      await applyVideoEvent(ctx, event)
    },
  })
}
