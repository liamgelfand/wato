# Runbook: deploying and operating the API

Short and practical. Variable reference: [API-V2.md](API-V2.md#environment-variables). Template: [`apps/api/.env.example`](../apps/api/.env.example).

## What runs where

| Piece | What | Notes |
| --- | --- | --- |
| `apps/api` | Fastify API + WebSocket (`/realtime`) | One process today. The realtime hub is in-memory, so run **one instance** until Redis pub/sub fan-out exists |
| Postgres 16 | Source of truth | Schema in `prisma/`, shared with the web app |
| Redis (optional) | Shared rate-limit counters | Without `REDIS_URL` limits are per process |
| Cloudflare Stream + R2 | Video and posters | `MEDIA_PROVIDER=cloudflare` in production |
| Resend | Email codes | `EMAIL_PROVIDER=resend` in production |
| Web (`app/`) | Landing, legal pages, `/d/[id]` share pages | Separate Next.js deploy |

## Deploy

1. Set the environment from `.env.example` in your host's secret store. Never commit real values.
   `NODE_ENV=production` additionally requires: Cloudflare media, Resend email, `APPLE_CLIENT_IDS`, non-placeholder secrets.
2. Build: `npm ci && npx prisma generate && npm run build -w @wato/contracts && npm run build -w @wato/api`.
3. Migrate **before** starting the new version: `npx prisma migrate deploy` (with `DATABASE_URL` set). Migrations are additive; CI checks they match `schema.prisma`.
4. Start: `node apps/api/dist/server.js`. If the environment is invalid the process prints every problem and exits 1 without listening.
5. Point the load balancer at `GET /ready` and set `TRUST_PROXY_HOPS` to the number of proxies in front (wrong values break per-IP rate limits).
6. Terminate TLS in front of the API (HSTS and other security headers are set by the API; CORS is closed unless `CORS_ORIGINS` is set. The mobile app does not need CORS).
7. Smoke test: `curl -fs https://API_HOST/ready`.

Rollback: redeploy the previous build. Migrations are not reverted; ship a forward fix.

## Probes

| Endpoint | Meaning | Use for |
| --- | --- | --- |
| `GET /health` | Process is up. Never touches dependencies | Liveness (restart on failure) |
| `GET /ready` | 200 when the database answers; 503 if it does not or the process is shutting down | Readiness (remove from rotation) |
| `GET /metrics` | Prometheus text. 404 unless `METRICS_TOKEN` is set; then `Authorization: Bearer <token>` | Scraping; keep it off the public internet if you can |

All three are exempt from the global per-IP rate limit.

## Shutdown

On SIGTERM/SIGINT the API fails `/ready` immediately, stops accepting connections, closes WebSockets, flushes pending error reports and closes the database. An unhandled rejection or uncaught exception is reported and then **exits 1 immediately** (no drain, like Node's default), so run under a supervisor that restarts it. `SHUTDOWN_TIMEOUT_MS` (default 15 s) is the upper bound; then it exits 1. Set the orchestrator's termination grace period above it.

## Logs

Structured JSON (pino) on stdout, one line per request with `reqId`. Every response carries `x-request-id` (an incoming well-formed one is reused); error bodies repeat it as `error.requestId`, so a user report can be matched to a log line.

Redacted before writing: `authorization` and `cookie` headers, and any `password`, `newPassword`, `token`, `accessToken`, `refreshToken`, `idToken`, `code`, `nonce`, `email`, `dateOfBirth` field. Query strings are never logged. Do not add request bodies to log calls.

## Error reporting

Off unless `SENTRY_DSN` is set. Then 500 responses (including Fastify's own 5xx errors), unhandled rejections and uncaught exceptions are posted to the Sentry (or Sentry-compatible) ingest URL with: error type, message, stack, request id, method and route pattern. No bodies, headers, tokens or user ids. Set `SENTRY_ENVIRONMENT` and `SENTRY_RELEASE` (git sha) so events are attributable. Delivery failures are swallowed so reporting can never break a request. The reporter has no SDK dependency; if you later want breadcrumbs or performance traces, swap in `@sentry/node` behind the `ErrorReporter` interface (`apps/api/src/lib/error-reporter.ts`).

## Metrics

| Series | Type | Notes |
| --- | --- | --- |
| `wato_http_requests_total{method,route,status}` | counter | `route` is the route pattern, `status` the class (`2xx`..) |
| `wato_http_request_duration_seconds{method,route}` | histogram | |
| `wato_unhandled_errors_total` | counter | Unexpected 500s; also what Sentry receives. Deliberate 502/503 are only in the request counter |
| `wato_realtime_connections` | gauge | Open WebSockets |
| `wato_realtime_connections_total`, `_messages_received_total`, `_events_sent_total`, `_slow_consumers_total` | counter | Since process start |
| `wato_process_uptime_seconds`, `wato_process_resident_memory_bytes` | gauge | |

Suggested alerts: `/ready` failing for more than 1 minute; 5xx ratio above 2% for 5 minutes; p95 latency above 1 s; `wato_realtime_slow_consumers_total` rising quickly.

## Common incidents

| Symptom | Check |
| --- | --- |
| API exits at boot | The printed list names each bad variable (`docs/API-V2.md`) |
| `/ready` 503 | Database reachable? `DATABASE_URL`, connection limit (pool of 10) |
| Everyone hits 429 | `TRUST_PROXY_HOPS` too low: all clients look like the proxy's IP |
| No emails | `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, sender domain verified |
| Clips stuck processing | Stream webhook (`POST /webhooks/stream`), `STREAM_WEBHOOK_SECRET` matches |
| Live comments missing | More than one API instance (hub is per process), or the load balancer drops WebSocket upgrades / idle timeouts below 60 s |

## Routine jobs

- Purge soft-deleted accounts: `apps/api/src/jobs/purge-deleted-users.ts` is a **stub and is not scheduled**. Its header lists what must be finished first (delete stored files, decide what happens to the user's dares). Until then, deleted accounts stay soft-deleted: the privacy policy's 30-day removal promise is not yet met, so finish this before launch.
- Dependency audit: CI runs `npm audit` (non-blocking). Review it weekly; see [SECURITY-REVIEW.md](SECURITY-REVIEW.md#dependencies-npm-audit---omit-dev).
