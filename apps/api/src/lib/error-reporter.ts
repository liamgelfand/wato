import { randomUUID } from 'node:crypto'

/** Where unexpected (5xx, crash) errors go. The default does nothing; set SENTRY_DSN to ship them. */
export interface ErrorReporter {
  readonly enabled: boolean
  capture(err: unknown, context?: { requestId?: string; route?: string; method?: string }): void
  flush(timeoutMs?: number): Promise<void>
}

export const noopReporter: ErrorReporter = {
  enabled: false,
  capture() {},
  async flush() {},
}

export interface SentryOptions {
  dsn: string
  environment: string
  release?: string | undefined
  fetch?: typeof fetch
}

/** `https://<key>@<host>/<project>` -> the envelope endpoint and auth header Sentry (and Sentry-compatible servers) expect. */
export function parseDsn(dsn: string) {
  const url = new URL(dsn)
  const projectId = url.pathname.split('/').filter(Boolean).pop()
  if (!url.username || !projectId) throw new Error('SENTRY_DSN must look like https://<key>@<host>/<project-id>')
  const prefix = url.pathname.split('/').filter(Boolean).slice(0, -1).join('/')
  return {
    endpoint: `${url.protocol}//${url.host}${prefix ? `/${prefix}` : ''}/api/${projectId}/envelope/`,
    key: url.username,
  }
}

/**
 * Sends events with plain `fetch` using Sentry's envelope format, so no SDK is needed. Only the error
 * type, message, stack and request id/route are sent: never bodies, headers, tokens or user data.
 */
export function createSentryReporter(opts: SentryOptions): ErrorReporter {
  const { endpoint, key } = parseDsn(opts.dsn)
  const send = opts.fetch ?? fetch
  const inflight = new Set<Promise<unknown>>()

  return {
    enabled: true,
    capture(err, context = {}) {
      const error = err instanceof Error ? err : new Error(String(err))
      const eventId = randomUUID().replace(/-/g, '')
      const event = {
        event_id: eventId,
        timestamp: Date.now() / 1000,
        platform: 'node',
        level: 'error',
        environment: opts.environment,
        ...(opts.release && { release: opts.release }),
        tags: { ...(context.route && { route: context.route }), ...(context.method && { method: context.method }) },
        ...(context.requestId && { extra: { requestId: context.requestId } }),
        exception: {
          values: [{ type: error.name, value: error.message, stacktrace: { frames: toFrames(error.stack) } }],
        },
      }
      const body = [
        JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() }),
        JSON.stringify({ type: 'event' }),
        JSON.stringify(event),
      ].join('\n')
      const p = send(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-sentry-envelope',
          'x-sentry-auth': `Sentry sentry_version=7, sentry_key=${key}, sentry_client=wato-api/1`,
        },
        body,
        signal: AbortSignal.timeout(5000),
      })
        .catch(() => undefined) // reporting must never break the request path
        .finally(() => inflight.delete(p))
      inflight.add(p)
    },
    async flush(timeoutMs = 2000) {
      await Promise.race([Promise.allSettled([...inflight]), new Promise((r) => setTimeout(r, timeoutMs).unref())])
    },
  }
}

/** Sentry wants oldest frame first. */
function toFrames(stack: string | undefined) {
  return (stack ?? '')
    .split('\n')
    .slice(1)
    .map((l) => l.trim().replace(/^at /, ''))
    .filter(Boolean)
    .reverse()
    .map((fn) => ({ function: fn }))
}
