# Wato v2 API (`apps/api`)

Steps 3 and 4 of the Wato v2 plan: database layer, auth, users, friends, blocks, groups, then dares, clips and the feed for the standalone
Fastify API. The mobile app is unchanged and share the same Postgres
schema (`prisma/schema.prisma`, the single source of truth).

## Contents

- [Running it](#running-it)
- [Environment variables](#environment-variables)
- [Running the tests](#running-the-tests)
- [Conventions](#conventions)
- [Route table](#route-table)
- [Dares, clips and the feed](#dares-clips-and-the-feed-step-4)
- [Reactions, comments, DMs and realtime](#reactions-comments-dms-and-realtime-step-5)
- [Auth design](#auth-design)
- [Database changes](#database-changes)
- [Security review lessons applied](#security-review-lessons-applied)
- [Not done / follow-ups](#not-done--follow-ups)

## Running it

```bash
npm install                          # from the repo root
docker compose up db -d              # Postgres on 127.0.0.1:5432 (see docker-compose.yml)
npx prisma generate                  # generates @prisma/client from prisma/schema.prisma (shared with Next.js)
npx prisma migrate deploy            # DATABASE_URL must point at the database
npm run seed:campuses -w @wato/api   # idempotent: UConn + McGill (safe in production)
npm run seed:demo -w @wato/api       # dev only: fake UConn users, groups, dares, clips, feed (see below)
npm run dev:api                      # port 4000, console email provider (codes are printed to stdout)
```

The API uses Prisma 7 with the `pg` adapter, wired like the root `lib/db.ts` (`apps/api/src/lib/db.ts`).

## Environment variables

Validated with zod at startup (`apps/api/src/config/env.ts`); the process refuses to start on invalid
values. [`apps/api/.env.example`](../apps/api/.env.example) lists every name with empty or obviously fake
values. Secrets have **no defaults**.

| Variable | Required | Description | Placeholder / default |
| --- | --- | --- | --- |
| `NODE_ENV` | no | `development`, `test`, `production` | `development` |
| `HOST`, `PORT` | no | Bind address and port | `0.0.0.0`, `4000` |
| `LOG_LEVEL` | no | pino level | `info` |
| `CORS_ORIGINS` | no | Comma-separated allowed origins; empty = none | empty |
| `TRUST_PROXY_HOPS` | no | Reverse proxies in front of the API (0 = exposed directly). The client IP is the address the nearest trusted proxy saw; the raw `x-forwarded-for` is never trusted beyond this | `0` |
| `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW` | no | Global per-IP backstop (health, readiness and metrics are exempt) | `100`, `1 minute` |
| `SHUTDOWN_TIMEOUT_MS` | no | On SIGTERM/SIGINT `/ready` fails at once; in-flight requests get this long to finish before the process exits 1 | `15000` |
| `SENTRY_DSN` | no | Enables error reporting (5xx, uncaught exceptions) to Sentry or a Sentry-compatible server. Unset = off, nothing is sent | empty |
| `SENTRY_ENVIRONMENT`, `SENTRY_RELEASE` | no | Event tags (environment defaults to `NODE_ENV`) | `production`, git sha |
| `METRICS_TOKEN` | no (min 16 chars) | Bearer token for `GET /metrics`. Unset = the route answers 404 | random string |
| `DATABASE_URL` | **yes** | Postgres connection string | `postgresql://USER:PASSWORD@HOST:5432/wato` |
| `REDIS_URL` | no | Shared rate-limit store. In-memory when unset (per process) | `redis://HOST:6379` |
| `JWT_ACCESS_SECRET` | **yes** | HS256 key for access tokens, min 32 chars. Must not be `NEXTAUTH_SECRET` | 32+ random chars |
| `CODE_HASH_SECRET` | **yes** | HMAC key for emailed codes, min 32 chars, must differ from the JWT secret | 32+ random chars |
| `JWT_ISSUER`, `JWT_AUDIENCE` | no | Token `iss` / `aud` | `wato-api`, `wato-mobile` |
| `ACCESS_TOKEN_TTL_SEC` | no | 60 to 3600 | `900` (15 min) |
| `REFRESH_TOKEN_TTL_DAYS` | no | Idle lifetime of a refresh token | `30` |
| `BCRYPT_COST` | no | 4 to 15 (tests use 4) | `12` |
| `APPLE_CLIENT_IDS` | for Apple sign-in (**required in production**) | Comma-separated accepted audiences: iOS bundle id, Services id for web | `com.example.app` |
| `GOOGLE_CLIENT_IDS` | for Google sign-in | Comma-separated OAuth client ids (iOS, Android, web) | `1234-abc.apps.googleusercontent.com` |
| `EMAIL_PROVIDER` | no | `console` (dev only, rejected in production) or `resend` | `console` |
| `RESEND_API_KEY`, `EMAIL_FROM` | with `resend` | Resend API key and sender | `re_xxx`, `Wato <no-reply@example.com>` |
| `MEDIA_PROVIDER` | no | `fake` (in-memory Stream + R2), `local` (files on disk served by the API, see "Local media") or `cloudflare`. `fake` and `local` are rejected in production | `fake` |
| `PUBLIC_BASE_URL` | with `local` on a phone | Origin clients reach the API at, used in `local` media URLs. For Expo Go on a phone this must be the PC's LAN address, not localhost | `http://192.168.1.20:4000` (default `http://localhost:$PORT`) |
| `LOCAL_MEDIA_DIR` | no | Where `local` keeps videos and posters (git-ignored) | `apps/api/.local-media` |
| `REPORT_HIDE_THRESHOLD` | no | Distinct open reporters after which a dare or clip is hidden automatically (1 to 50) | `3` |
| `CLIP_MAX_SECONDS` | no | Longest clip, 30 to 60. Enforced by Stream at upload and re-checked from the webhook duration | `60` |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_STREAM_API_TOKEN`, `STREAM_CUSTOMER_CODE` | with `cloudflare` | Stream account, API token (Stream edit) and `customer-<code>` subdomain | account id, token, code |
| `STREAM_SIGNING_KEY_ID`, `STREAM_SIGNING_KEY_JWK` | with `cloudflare` | Stream signing key id and its private JWK (base64 of the JSON); playback URLs are signed locally and expire after 1 hour | key id, base64 JWK |
| `STREAM_WEBHOOK_SECRET` | with `cloudflare` (min 16 chars) | HMAC secret for `POST /webhooks/stream`. Without it the route answers 503 | random string |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | with `cloudflare` | R2 S3 credentials and the private bucket (poster images) | key id, secret, bucket name |

In production the API additionally rejects secrets that look like placeholders (`change-me`, `example`, ...).
A provider whose client id list is empty rejects every token for that provider.

## Running the tests

```bash
npm run build -w @wato/contracts     # once, so typecheck can resolve @wato/contracts
npm run typecheck -w @wato/api
npm run test -w @wato/api            # unit tests, no database needed
```

Integration tests run against a **real Postgres**. Locally:

```bash
docker compose --profile test up db-test -d --wait     # throwaway Postgres on 127.0.0.1:5442 (tmpfs)
export TEST_DATABASE_URL=postgresql://postgres:<DB_TEST_PASSWORD>@127.0.0.1:5442/wato_test   # password from docker-compose.yml (db-test)
npx prisma generate
npm run test:integration -w @wato/api                  # applies migrations + seeds campuses itself
docker compose --profile test down                     # when done
```

`TEST_DATABASE_URL` is mandatory for integration tests: the suite fails loudly instead of skipping.
Tests never touch the network: email goes to an in-memory sender, Apple/Google JWKS are local key sets,
and Resend is exercised with a mocked `fetch`. CI (the `Workspaces` job) runs both suites with a Postgres service container.

## Conventions

- **Errors**: `{ "error": { "code": "VALIDATION_ERROR", "message": "...", "requestId": "...", "details": [{ "path": "email", "message": "..." }] } }`.
  `details` holds paths and messages only, never submitted values. 5xx responses are generic.
- **Request ids**: every response carries `x-request-id` (a well-formed incoming one is reused). Logs carry it as `reqId`.
- **Validation**: params, query, body and response of every route are parsed with zod schemas from `@wato/contracts`
  (`apps/api/src/lib/router.ts`). A response that violates its schema is a 500, not silently sent.
- **Auth level is mandatory** on every route definition: `public`, `user` (valid access token), `adult`
  (also requires an 18+ confirmation), `moderator` (role MODERATOR or ADMIN) or `admin` (role ADMIN). Banned accounts get `403 ACCOUNT_BANNED`. The access token is re-checked against the database on every request
  (user not deleted, session not revoked).
- **Pagination**: `?limit=` (1 to 50, default 20, hard maximum 50) and `?cursor=` (opaque); responses are
  `{ items, nextCursor }`. `/friends/search` is a bounded prefix search without a cursor.
- **Code attempts** are the one deliberate per-account lockout: a code allows 5 wrong attempts, then is dead; the owner requests a new one (60 s cooldown).
- **Not found vs forbidden**: resources a caller may not know about (other users' friend requests, sessions,
  private groups, blocked users) return the same `404` as missing ones.
- **Logging**: pino with redaction of `authorization`, `cookie`, `password`, `code`, `token`, `idToken`, `refreshToken`,
  `nonce` and `email`; handlers never log bodies, and query strings are dropped from request logs.
- **Rate limits**: namespaced keys `wato:rl:<rule>:<subject>`; subjects are IP, user id, or a hash of the target
  email (no emails in Redis). Redis is used when `REDIS_URL` is set. If Redis fails, counting falls back to a
  per-process in-memory counter (limits keep being enforced; the failure is logged). Beyond the per-route limits in
  the table, handlers also apply per-account limits, keyed by hash(email + client IP) so that someone else's guesses from another address can never lock the owner out: `login-account` 10/15 min, `register-email` 5/h,
  `verify-email-account` 10/h, `pw-forgot-account` 5/h, `pw-reset-account` 10/h. Exceeding returns `429` with `Retry-After`.

## Route table

Generated from the route registry (`app.routeTable`); a unit test fails if a route is missing from this table.
`/health`, `/ready` and `/metrics` are operational endpoints (not in the route table; see [RUNBOOK.md](RUNBOOK.md)). Limits shown are the per-route rules (`by ip` / `by user`).

| Route | Auth | Summary | Status | Limits |
| --- | --- | --- | --- | --- |
| `POST /auth/register` | public | Register with email + password (18+). Always answers 202; a code is emailed. | 202 | register-ip: 10/3600s per ip |
| `POST /auth/verify-email` | public | Verify the emailed code and receive tokens | 200 | verify-email-ip: 20/600s per ip |
| `POST /auth/login` | public | Log in with email + password | 200 | login-ip: 20/60s per ip |
| `POST /auth/apple` | public | Sign in with Apple using the provider's identity token | 200 | social-apple-ip: 30/60s per ip |
| `POST /auth/google` | public | Sign in with Google using the provider's identity token | 200 | social-google-ip: 30/60s per ip |
| `POST /auth/refresh` | public | Rotate a refresh token (single use; reuse revokes the session) | 200 | refresh-ip: 60/60s per ip |
| `POST /auth/logout` | user | Revoke the current session | 204 | - |
| `POST /auth/logout-all` | user | Revoke every session of the current user | 204 | - |
| `GET /auth/sessions` | user | List active sessions (devices) | 200 | - |
| `DELETE /auth/sessions/:id` | user | Revoke one of your sessions | 204 | - |
| `POST /auth/edu/send` | user | Email a 6-digit code to a campus address | 202 | edu-send-user: 5/3600s per user; edu-send-ip: 20/3600s per ip |
| `POST /auth/edu/verify` | user | Verify the campus code (5 attempts, 15 minute expiry) | 204 | edu-verify-user: 20/3600s per user |
| `POST /auth/password/forgot` | public | Email a password-reset code (always 202) | 202 | pw-forgot-ip: 10/3600s per ip |
| `POST /auth/password/reset` | public | Set a new password with the emailed code; revokes all sessions | 204 | pw-reset-ip: 20/3600s per ip |
| `GET /users/me` | user | Your own profile | 200 | - |
| `PATCH /users/me` | user | Update username, display name, bio, privacy; remove avatar | 200 | profile-update-user: 30/3600s per user |
| `POST /users/me/age` | user | Confirm you are 18+ (for accounts created before the age gate) | 204 | - |
| `POST /users/me/avatar/upload-url` | user | Avatar upload URL (not implemented: 501) | 200 | - |
| `POST /users/me/delete-code` | user | Email a code that authorises account deletion | 202 | delete-code-user: 3/3600s per user |
| `DELETE /users/me` | user | Delete your account (soft delete, purged later). Needs the emailed code and your password | 204 | delete-account-user: 10/3600s per user |
| `GET /users/username-available` | user | Is a username free? | 200 | username-check-user: 60/60s per user |
| `GET /users/:username` | user | Public profile with post/follower/following counts, streak and your follow state (404 if missing, deleted or blocked in either direction) | 200 | profile-view-user: 120/60s per user |
| `GET /users/:username/followers` | user | Followers, newest first, with your follow state per row (cursor paginated; blocked/deleted hidden; empty for private profiles unless friend or self) | 200 | profile-followers-user: 120/60s per user |
| `GET /users/:username/following` | user | Who they follow (same rules as followers) | 200 | profile-following-user: 120/60s per user |
| `GET /users/:username/attempts` | user | Their posted clips, newest first (cursor paginated; removed, hidden, blocked and non-member group clips excluded; empty for private profiles unless friend or self) | 200 | profile-clips-user: 120/60s per user |
| `PUT /users/:username/follow` | user | Follow a user (idempotent; 400 for yourself) | 200 | follow-user: 120/3600s per user |
| `DELETE /users/:username/follow` | user | Unfollow a user (idempotent) | 200 | |
| `GET /friends` | adult | Your friends (paginated) | 200 | - |
| `GET /friends/search` | adult | Search users by username prefix (excludes you, blocked and deleted users) | 200 | user-search-user: 60/60s per user |
| `GET /friends/requests` | adult | Pending friend requests (incoming or outgoing) | 200 | - |
| `POST /friends/requests` | adult | Send a friend request by username | 201 | friend-request-user: 30/3600s per user; friend-request-ip: 100/3600s per ip |
| `POST /friends/requests/:id/accept` | adult | Accept an incoming request | 200 | - |
| `POST /friends/requests/:id/decline` | adult | Decline an incoming request (the sender is not told) | 204 | - |
| `DELETE /friends/requests/:id` | adult | Cancel a request you sent | 204 | - |
| `DELETE /friends/:id` | adult | Remove a friend (by friendship id) | 204 | - |
| `GET /blocks` | user | Users you have blocked | 200 | - |
| `POST /blocks` | user | Block a user (removes any friendship or pending request between you) | 201 | block-user: 60/3600s per user |
| `DELETE /blocks/:userId` | user | Unblock a user (idempotent) | 204 | - |
| `POST /groups` | adult | Create a group on your campus (you become OWNER) | 201 | group-create-user: 10/3600s per user |
| `GET /groups` | adult | Groups you belong to (paginated) | 200 | - |
| `POST /groups/join` | adult | Join a group with an invite token | 200 | group-join-user: 20/3600s per user; group-join-ip: 60/3600s per ip |
| `GET /groups/:id` | adult | Group details (members, or public groups open to your campus) | 200 | - |
| `POST /groups/:id/join` | adult | Join a public group without an invite | 200 | group-join-user: 20/3600s per user |
| `PATCH /groups/:id` | adult | Update a group (ADMIN+; privacy and cross-campus are OWNER only) | 200 | - |
| `DELETE /groups/:id` | adult | Delete a group (OWNER) | 204 | - |
| `POST /groups/:id/leave` | adult | Leave a group (the owner must transfer ownership first, unless alone) | 204 | - |
| `GET /groups/:id/members` | adult | Members of a group (members only; hides users blocked either way) | 200 | - |
| `PATCH /groups/:id/members/:userId` | adult | Promote/demote a member (OWNER). Setting OWNER transfers ownership | 204 | - |
| `DELETE /groups/:id/members/:userId` | adult | Remove a member (OWNER: anyone else; ADMIN: members only) | 204 | - |
| `POST /groups/:id/invites` | adult | Create an invite link token (ADMIN+). The token is shown once | 201 | invite-create-user: 30/3600s per user |
| `GET /groups/:id/invites` | adult | Active invites (ADMIN+); tokens are never returned again | 200 | - |
| `DELETE /groups/:id/invites/:inviteId` | adult | Revoke an invite (ADMIN+) | 204 | - |
| `GET /dares/templates` | adult | Dare template library (optionally by category) | 200 | - |
| `POST /dares` | adult | Dare a friend or a group (template or custom text; the dare policy is enforced) | 201 | dare-create-user: 30/3600s per user; dare-create-ip: 120/3600s per ip |
| `GET /dares` | adult | Dares you received (`role=received`), sent, or all open ones (`role=open`); `sort=new` (default) or `sort=trending` (most clips first, then newest; opaque cursor) (paginated) | 200 | - |
| `GET /dares/:id/attempts` | adult | Posted clips on a challenge, newest first (block-aware, paginated) | 200 | - |
| `GET /dares/:id` | adult | One dare (giver, target or group member; 404 otherwise or if blocked) | 200 | - |
| `POST /dares/:id/accept` | adult | Accept a dare sent to you (private; nobody is notified of declines) | 200 | dare-respond-user: 120/3600s per user |
| `POST /dares/:id/decline` | adult | Decline a dare sent to you. No public penalty: not shown in feeds, groups or points | 204 | dare-respond-user: 120/3600s per user |
| `DELETE /dares/:id` | adult | Cancel a dare you gave (while it is open) | 204 | - |
| `POST /dares/:id/attempts` | adult | Start an attempt: returns a Stream direct upload URL (and an R2 presigned poster URL) | 201 | attempt-create-user: 20/3600s per user; attempt-create-ip: 100/3600s per ip |
| `GET /attempts/:id` | adult | An attempt and its processing status (yours, one in your feed, or on a dare you gave) | 200 | - |
| `POST /attempts/:id/uploaded` | adult | Tell the API the upload(s) finished: verifies the poster in R2 and marks the clip as processing | 200 | attempt-uploaded-user: 60/3600s per user |
| `POST /attempts/:id/confirm` | adult | Dare-giver confirms a group-dare clip | 200 | attempt-decide-user: 200/3600s per user |
| `POST /attempts/:id/dispute` | adult | Dare-giver disputes a group-dare clip (hides it from feeds; the completer can appeal in a later step) | 200 | attempt-decide-user: 200/3600s per user |
| `DELETE /attempts/:id` | adult | Delete your own attempt and its video | 204 | - |
| `GET /feed` | adult | Posted clips from friends and your groups, newest first (block-aware, cursor paginated) | 200 | feed-user: 240/60s per user |
| `POST /reports` | adult | Report a user, dare or clip (one report per target per person; may auto-hide at the threshold) | 201 | report-user-hour: 20/3600s per user; report-user-day: 60/86400s per user; report-ip-hour: 100/3600s per ip |
| `GET /mutes` | adult | Users you have muted | 200 | - |
| `POST /mutes` | adult | Mute a user: their clips and dares disappear from your feed and inbox (they are not told). Idempotent | 201 | mute-user: 60/3600s per user |
| `DELETE /mutes/:userId` | adult | Unmute a user (idempotent) | 204 | - |
| `GET /safety/status` | adult | Your strikes, active suspension and ban state (the ids you need to appeal) | 200 | - |
| `POST /attempts/:id/appeal` | adult | Appeal a disputed clip (completer only, once). A moderator decides | 201 | appeal-user: 10/86400s per user |
| `POST /appeals` | adult | Appeal a strike (a takedown or suspension that came with it is reviewed again) | 201 | appeal-user: 10/86400s per user |
| `GET /appeals` | adult | Your appeals and their outcomes | 200 | - |
| `GET /jury/cases` | adult | Clips you were randomly selected to judge (open, not yet voted) | 200 | jury-read-user: 120/60s per user |
| `GET /jury/cases/:id` | adult | One case you are a juror on | 200 | jury-read-user: 120/60s per user |
| `POST /jury/cases/:id/vote` | adult | Cast your one blind vote. Rejections need a reason code. Nothing is revealed until the case closes | 204 | jury-vote-user: 60/3600s per user |
| `GET /moderation/reports` | moderator | Moderation queue: reports newest first; filter to HIGH priority (consent, sexual) to work them first | 200 | moderation-user: 1200/3600s per user |
| `POST /moderation/reports/:id/resolve` | moderator | Resolve a report and every other open report on the same target (dismiss, hide, remove and strike, or strike the user) | 200 | moderation-user: 1200/3600s per user |
| `POST /moderation/takedowns` | moderator | Take down a dare, clip, comment or message immediately (consent requests, urgent reports), optionally with a strike | 200 | moderation-user: 1200/3600s per user |
| `POST /moderation/restorations` | moderator | Restore a hidden dare, clip, comment or message | 204 | moderation-user: 1200/3600s per user |
| `GET /moderation/appeals` | moderator | Appeals awaiting a decision | 200 | moderation-user: 1200/3600s per user |
| `POST /moderation/appeals/:id/resolve` | moderator | Decide an appeal: uphold the original decision or overturn it (clip confirmed, or strike revoked and content restored) | 204 | moderation-user: 1200/3600s per user |
| `POST /moderation/jury-cases` | moderator | Open a blind jury case for a posted clip (public challenges). Draws jurors who are not participants or their friends | 201 | moderation-user: 1200/3600s per user |
| `POST /moderation/users/:id/ban` | admin | Ban an account (admins only): sessions are revoked and the user disappears from every read path | 204 | moderation-user: 1200/3600s per user |
| `POST /moderation/users/:id/unban` | admin | Lift a ban and any suspension (admins only) | 204 | moderation-user: 1200/3600s per user |
| `GET /moderation/audit-log` | admin | Append-only log of moderation and enforcement actions (admins only) | 200 | moderation-user: 1200/3600s per user |
| `GET /attempts/:id/reactions` | adult | Reaction counts on a clip you can see, and your own reaction | 200 | reaction-read-user: 240/60s per user |
| `PUT /attempts/:id/reaction` | adult | React to a clip (one reaction per person; sending another replaces it). There is no downvote | 200 | reaction-user-min: 60/60s per user; reaction-user-hour: 600/3600s per user |
| `DELETE /attempts/:id/reaction` | adult | Remove your reaction from a clip (idempotent) | 200 | reaction-user-min: 60/60s per user |
| `GET /attempts/:id/counts` | adult | Group-only "counts" marks on a clip. Non-members get eligible=false and no count | 200 | counts-read-user: 240/60s per user |
| `PUT /attempts/:id/counts` | adult | Mark a clip as counting (idempotent). Active members of the challenge group only, never your own clip | 200 | counts-write-user: 60/60s per user |
| `DELETE /attempts/:id/counts` | adult | Undo your "counts" mark (idempotent) | 200 | counts-write-user: 60/60s per user |
| `GET /attempts/:id/comments` | adult | Comments on a clip you can see, newest first (hides blocked and muted people; cursor paginated) | 200 | comment-read-user: 240/60s per user |
| `POST /attempts/:id/comments` | adult | Comment on a clip you can see (1 to 280 characters, screened, delivered live to people watching) | 201 | comment-user-min: 10/60s per user; comment-user-hour: 120/3600s per user |
| `DELETE /comments/:id` | adult | Delete a comment you wrote, or any comment on your own clip | 204 | comment-delete-user: 60/3600s per user |
| `POST /dm/threads` | adult | Open (or fetch) your 1:1 thread with a friend. Strangers, blocked users and removed accounts are a 404 | 200 | dm-open-user: 60/3600s per user |
| `GET /dm/threads` | adult | Your inbox: threads with messages, most recent first (blocked and removed people are hidden) | 200 | dm-read-user: 240/60s per user |
| `GET /dm/threads/:id` | adult | One of your threads (participants only) | 200 | dm-read-user: 240/60s per user |
| `GET /dm/threads/:id/messages` | adult | Messages in one of your threads, newest first (participants only; cursor paginated) | 200 | dm-read-user: 240/60s per user |
| `POST /dm/threads/:id/messages` | adult | Send a message (1 to 1000 characters, friends only, screened, delivered live) | 201 | dm-send-user-min: 30/60s per user; dm-send-user-hour: 600/3600s per user |
| `POST /dm/threads/:id/read` | adult | Mark a thread as read up to now | 204 | dm-read-mark-user: 240/60s per user |
| `GET /realtime` | user | WebSocket for live comments, reactions and new DMs (first message authenticates with the access token) | 101 | realtime-connect-ip: 60/60s per ip |
| `POST /webhooks/stream` | public | Cloudflare Stream webhook (HMAC signature verified; replays outside 5 minutes rejected) | 204 | webhook-stream-ip: 600/60s per ip |
| `GET /health` | public | Liveness (process is up; never touches the database) | 200 | none |
| `GET /ready` | public | Readiness: 503 while draining or when the database is unreachable | 200 | none |
| `GET /metrics` | metrics token | Prometheus text: HTTP request count and latency by route pattern, unexpected errors, realtime connections and event counters. 404 unless `METRICS_TOKEN` is set | 200 | none |

Request/response shapes live in `packages/contracts/src` (`auth.ts`, `user.ts`, `friend.ts`, `group.ts`, `common.ts`).
There is no generated OpenAPI document yet; the contracts are the schema source.

## Reactions, comments, DMs and realtime (step 5)

Migration `prisma/migrations/20261217000000_v2_reactions_comments_dms` adds `ClipReaction`, `ClipComment`, `DmThread` and
`DirectMessage`, and the `COMMENT` and `MESSAGE` values of `SafetyTargetType`. Legacy `AttemptReaction`, `AttemptComment`,
`MessageThread` and `Message` belong to the old backend and are untouched.

- **Reactions** (`FIRE DEAD WOW W`): one per person per clip; `PUT` replaces it, `DELETE` removes it. Counts exclude people on either
  side of a block with the viewer. There is no downvote and no public list of who reacted.
- **Clip visibility** for reactions, comments and live subscriptions is exactly the feed rule (`findViewableClip`): a posted, ready,
  unhidden clip in the viewer's audience, with neither author nor dare-giver blocked. Everything else is the same `404` as a missing clip.
- **Comments**: 1 to 280 characters, trimmed, no control characters. The list hides held and removed comments and comments from blocked
  or muted people. Authors can delete their own; the clip's author can delete any comment on it (soft delete: the text is kept so reports
  filed before the removal stay reviewable). Comments are screened with the text screen (`BLOCK` is `422 CONTENT_BLOCKED`; `REVIEW`
  posts and opens an automated report). Sends are limited to 10/min and 120/h per user and 8/min per clip.
- **Direct messages**: 1:1, friends only. `POST /dm/threads` is get-or-create (a pair has one thread, `userAId < userBId`). Only the two
  participants can read a thread. A block in either direction, or a banned or deleted counterpart, makes the whole thread a `404` for both
  sides and removes it from the inbox; sending after an unfriend is `403 NOT_FRIENDS`. Messages are 1 to 1000 characters and screened like
  comments (a `REVIEW` verdict delivers the message and opens an automated report that a moderator can see; `BLOCK` refuses it). Sends are
  limited to 30/min and 600/h per user and 20/min per thread. Unread counts come from a per-participant read marker.
- **Suspended users** cannot react, comment or send DMs (`403 ACCOUNT_SUSPENDED`).
- **Reports and moderation**: `POST /reports` accepts `COMMENT` and `MESSAGE` targets (`targetId` is the comment or message id). A
  comment must be visible to the reporter; a message must be in a thread the reporter is part of (reporting someone you blocked is fine).
  Comments and messages use the same holds, auto-hide threshold, takedown, restore, strike and appeal flow as clips; a held comment or
  message disappears from every read path. The moderation queue shows the reported text as `preview` for these two types only.
- **Realtime** (`GET /realtime`, WebSocket upgrade on the API's HTTP server, JSON text frames; schemas in
  `packages/contracts/src/social.ts`). The first client message must be `{ "type": "auth", "token": "<access token>" }` within 5 seconds (the
  token is never sent in the URL, so it never reaches logs); invalid tokens close with `4401`, banned or under-18 accounts with `4403`.
  Then `{ "type": "subscribe", "attemptId" }` (max 5 per socket; visibility is checked as for REST and anything else answers
  `{ "type": "error", "code": "NOT_FOUND" }`) delivers `comment.created`, `comment.removed` and `reaction` events for that clip.
  `dm.message` events for your threads arrive without subscribing. Every delivery re-checks that the clip is not hidden and the author is
  not blocked with (or, for comments, muted by) the receiver. Once a minute the server revalidates each socket's session (revoked or
  banned: close `4440`), drops subscriptions the viewer can no longer see and pings; a socket that misses a ping is terminated. Limits:
  60 connections/min per IP, 5 sockets per user (the oldest is closed with `4409`), 2 KB frames, 40 inbound messages per 10 s (`4429`).
  Events are only delivered to sockets on the same API process: running several instances needs a Redis pub/sub fan-out (not built).

## Auth design

**Tokens.** Access token: JWT (HS256, `iss`/`aud`/`jti`, `typ: at+jwt`), 15 minutes, carrying `sub` and `sid` (the
session). Refresh token: 256 random bits, only its SHA-256 is stored (`MobileRefreshToken.tokenHash`). Each login
starts a *family* (`familyId` = the session id). Refresh is single use: the old row is claimed with a
compare-and-set (`usedAt`) and a new token in the same family is issued. Presenting a used token again, or losing a
rotation race, **revokes the whole family** (`revokedAt`) and logs a warning. Logout revokes the family;
logout-all and password reset revoke everything. `GET /auth/sessions` lists devices (one per live family).
Tokens created by the Next.js app have no `familyId` and keep working with the old code; the API gives them a family on first rotation.

**Email + password.** bcrypt (cost 12). Existing Next.js hashes verify unchanged and are upgraded to the current
cost on login. A bcrypt comparison always runs (dummy hash for unknown or social-only accounts) and all failures
return the same `401`. `POST /auth/register` always answers `202` and emails either a code (new or
still-unverified address) or a notice (existing account), so it does not reveal which addresses are registered
(usernames are public, so `USERNAME_TAKEN` is reported). While a verification code is outstanding (60 s resend cooldown) a repeated registration for the same pending
address is ignored: it does not change the pending password or username, void the code or send another email, so it
can neither grief the owner nor mail-bomb the address. After the cooldown the newest registration replaces the pending
one and gets a fresh code (which voids older ones), so a squatter cannot hold an address. `POST /auth/verify-email`
requires the registration password together with the code, so a code can only activate the credentials submitted with it.
New accounts must verify the emailed code before they can log in. Passwords: 8 to 72 bytes, a letter and a number.

**Age gate.** Registration requires `dateOfBirth`; under 18 is `403 UNDERAGE` and nothing is created. The date and
`ageConfirmedAt` are stored. Social sign-in requires `dateOfBirth` only when it would create an account (`400 AGE_REQUIRED`).
Accounts created before this step have no confirmation: they can log in, but `adult` routes (friends, groups) return
`403 AGE_CONFIRMATION_REQUIRED` until they call `POST /users/me/age`.

**Apple / Google.** The client sends the provider `idToken` and the raw `nonce` it used. The API verifies the signature
against the provider JWKS (fetched, cached and rate-limited by `jose`), algorithm (RS256/ES256 only), issuer,
audience (any configured client id), expiry, required claims, and that the token nonce equals the nonce or its SHA-256 hex.
Then: a known provider subject signs in; else a *provider-verified* email is linked to an existing account; else a new
account is created (needs `dateOfBirth`). Unverified emails are never used. If the matched account's email was never verified
(for example a legacy or squatted account), the link proves mailbox ownership: the password is cleared and existing
sessions are revoked, so the earlier registrant cannot keep access. Apple private relay addresses are accepted as the
account email and never match other accounts. Names are only used on account creation (Apple sends them once,
client-side). A provider email on a campus domain also marks the user campus-verified.

**Campus `.edu` verification.** `POST /auth/edu/send` emails a 6-digit code to `uconn.edu` (and subdomains) or
`mail.mcgill.ca` / `mcgill.ca`; `POST /auth/edu/verify` checks it. Codes: HMAC-SHA256 stored (never the code), 15 minute
expiry, 5 attempts (atomically counted), single use, 60 second resend cooldown, one live code per purpose. A verified
campus address is recorded as an `EMAIL` identity, so it can belong to only one account. A user keeps one campus.

**Account deletion and password reset.** `POST /users/me/delete-code` then `DELETE /users/me` with the code and, if the
account has a password, the password (re-authentication, SECURITY-REVIEW M-N4). It soft-deletes (`deletedAt`), revokes
sessions, removes friendships, and hands owned groups to the next member (or deletes them if empty). Deleted users are invisible
and cannot log in. `src/jobs/purge-deleted-users.ts` is the purge stub (hard delete after 30 days); it is not scheduled.
Password reset emails a code (`/auth/password/forgot`, always `202`) and `/auth/password/reset` sets the password and revokes all sessions.

## Dares, clips and the feed (step 4)

**Dares.** `POST /dares` targets a friend (`{type:"USER"}`, accepted friends only) or a group you are an active member of
(`{type:"GROUP"}`), with either a `templateId` from `GET /dares/templates` or custom `title`/`description`/`category`
(`FUNNY FITNESS SKILL CREATIVE FOOD SOCIAL OUTDOORS`) and `expiresInHours` (1 to 168, default 48). Non-friends, blocked and
unknown users, and groups you are not in, all answer `404`. Expiry is derived: a stored `OPEN` dare past `expiresAt` reads as
`EXPIRED`, and accepting, declining or attempting it is `409 DARE_CLOSED`. A direct dare becomes `COMPLETED` when the clip is posted;
a group dare stays open for any number of completers. The giver may cancel an open dare (`DELETE`).

**Accept / decline, no public penalty.** A response is a private `DareResponse` row. Declines never appear in feeds, groups,
notifications or points; only the decliner sees `myResponse`, and the giver of a *direct* dare sees `targetResponse` (the giver of a
group dare never learns who declined). A decline can be reversed with accept while the dare is open, and is refused once you
started an attempt.

**Dare policy** (`src/services/dare-policy.ts`, applied to the final text of every dare, templates included). Banned categories:
`ILLEGAL`, `DANGEROUS`, `SEXUAL`, `HAZING`, `ALCOHOL_CHUGGING` (any alcohol or drug consumption), `NON_CONSENTING` (strangers,
filming or touching people without their agreement). Violations are `422 DARE_POLICY_VIOLATION` with the category names in `details`
and never the submitted text. It is a deterministic, conservative keyword layer (accents, leetspeak and spaced-out letters are
folded) and is only the first line of defence: reports, takedown and an AI screen are later steps. `DARE_TEMPLATES` (25 curated
dares, all categories) is covered by a test that every template passes the policy.

**Attempts and the video pipeline.**
1. `POST /dares/:id/attempts` (optional `poster: {contentType: image/jpeg|image/webp, bytes <= 512 KiB}`) creates the attempt
   (`UPLOADING`) and returns a one-time Cloudflare Stream **direct upload** URL (POST multipart `file`, valid 30 minutes, capped
   at `CLIP_MAX_SECONDS`) and, if asked, an **R2 presigned PUT** for the poster at a server-generated random key (content type and
   length are signed). An unfinished or `FAILED` attempt is restarted with a new slot (the old video is deleted); otherwise `409 ALREADY_ATTEMPTED`.
2. `POST /attempts/:id/uploaded` verifies the poster object (existence, type, size; otherwise it is dropped and deleted) and moves
   the clip to `PROCESSING`.
3. Stream calls `POST /webhooks/stream`. The `Webhook-Signature: time=<unix>,sig1=<hex>` HMAC-SHA256 over `time.rawBody` is verified
   in constant time with a 5 minute replay window (`401` otherwise; the raw body is kept by the JSON parser for this). `ready`
   moves the clip to `READY` and posts the attempt; `error` fails it; a reported duration over the cap rejects the clip
   (`CLIP_TOO_LONG`) and deletes the video. Every transition is a compare-and-set on the clip status, so duplicate, replayed or
   out-of-order events are no-ops, and unknown video ids are ignored with `204`.
4. `GET /attempts/:id` reports `status` (`UPLOADING PROCESSING PENDING_CONFIRMATION CONFIRMED DISPUTED FAILED`) and `clip.status`
   (`AWAITING_UPLOAD PROCESSING READY FAILED REJECTED`). Signed playback URLs (HLS, thumbnail, poster; 1 hour) are only returned for
   `READY` clips the caller may see. Videos require signed URLs, so there are no public media links.

**Confirmation.** Direct-dare clips are `CONFIRMED` on posting. Group-dare clips are `PENDING_CONFIRMATION` (visible to the group)
until the dare-giver calls `/confirm`, or `/dispute` with a reason code (`DISPUTED`: hidden from feeds, still visible to the
completer and the giver). Only the giver can decide, once; everyone else gets `404`. The completer's appeal is a later step.

**Feed.** `GET /feed?scope=all|friends|groups&groupId=&limit=&cursor=`, newest posted first, cursor = last item id, limit max 50.
`friends`: clips on direct dares by you or your accepted friends. `groups`: clips on group dares in groups you are an active member
of (`groupId` narrows to one, `404` if you are not a member). `all` adds clips on dares you gave. Authors and dare-givers who
blocked or are blocked by you, deleted users, and clips that are not `READY` or are `DISPUTED`/`FAILED` are excluded. A direct dare
clip is therefore visible to the author's friends (the dare text is part of it).

**Media providers.** `src/services/media` defines `VideoProvider` and `ObjectStorage`; `FakeVideoProvider` / `FakeObjectStorage`
are in-memory (used by every test and by `MEDIA_PROVIDER=fake`), and `CloudflareStream` / `CloudflareR2` (hand-written SigV4
presigning, no SDK) are the real ones. The Cloudflare implementations are unit tested only for request signing and are **not
exercised against live Cloudflare** in CI; verify them in a staging account before launch. With the fake provider locally, finish a
clip by sending a correctly signed webhook yourself (see `signWebhook` in `src/services/media/webhook.ts`).

### Local media (development)

`MEDIA_PROVIDER=local` keeps video and posters on disk so the feed, clip detail and recording/upload flow work end to end
without Cloudflare. It is rejected in production, like `fake`.

```bash
# apps/api/.env
MEDIA_PROVIDER=local
PUBLIC_BASE_URL=http://<PC LAN IP>:4000   # NOT localhost: Expo Go on a phone must reach these URLs
npm run seed:media -w @wato/api           # downloads 9 stock clips and posters, and adds sound if ffmpeg is installed (needs internet)
npm run seed:demo -w @wato/api            # clips now use the real files and their real durations
```

- Files live in `apps/api/.local-media/` (`LOCAL_MEDIA_DIR` moves it): `videos/<uid>.mp4`, `thumbnails/<uid>.jpg`, `objects/<key>`.
  The directory is git-ignored; no video is committed.
- The API serves them under `/local-media/*` (GET/HEAD, HTTP Range supported as iOS requires, content type from the extension,
  only those three directories; `..`, absolute, backslash and encoded escapes are 404). These URLs are unauthenticated and exempt
  from the rate limit. They are not in the route table above because they only exist with the local provider.
- Playback is the plain MP4: `playback.hlsUrl` is an `.mp4` URL (expo-video plays it; the field name is historical).
- Upload: `POST /dares/:id/attempts` returns a signed, expiring `POST /local-media/upload/:uid` URL. It accepts the mobile uploader's
  multipart `file` field (or a raw MP4 body), MP4 only, up to 200 MB. Once the app calls `POST /attempts/:id/uploaded`, the same
  `applyVideoEvent` the Stream webhook uses marks the clip `READY` (duration read from the MP4; longer than `CLIP_MAX_SECONDS` is
  `REJECTED`). Posters use a signed `PUT /local-media/objects/<key>`.
- `npm run seed:media` reads `apps/api/src/scripts/media-manifest.json` (source page, download URL, author, license and a
  `good`/`loose` match rating per clip, plus an `audio` entry with its own license). The clips are Mixkit stock under the Mixkit Video
  Free License; the sound is Mixkit music or sound effects under their free licenses (no attribution needed). Mixkit videos have no
  audio track, so with ffmpeg available (`FFMPEG_PATH`, `PATH`, or the WinGet install) the script muxes the audio in as AAC with
  faststart, falls back to a synthesized bed if an audio download fails, and prints each clip's mean volume (volumedetect). Without
  ffmpeg it says so and the clips stay silent. Reruns skip files that already exist and have audio. The clips were chosen first and the seeded dares in `demo-data.ts` describe what each clip shows; a clip that
  does not fit its dare gets dropped from the manifest instead of kept as a bad match.
- Run `seed:demo` after `seed:media` so clip durations match the files. Without files, `seed:demo` behaves as before and the
  clips 404.

## Safety (step 6)



Reports, moderation, takedown, mutes, appeals, a blind jury, voter reputation and pre-post screening. Schema in migration

`prisma/migrations/20261215000000_v2_safety` (additive: new enums/tables `SafetyReport`, `Mute`, `Strike`, `Appeal`, `AuditLog`,

`JuryCase`, `JuryAssignment`, `VoterReputation`, and `ContentHold` from migration `20261216000000_v2_content_holds`; nullable `hiddenAt` on `Dare` and `DareAttempt`; nullable `bannedAt` and

`suspendedUntil` on `User`). The legacy `Report` model is untouched.



- **Reports** (`POST /reports`): target `USER`, `DARE` or `CLIP` (for `CLIP`, `targetId` is the **attempt id**). Reasons: `HARASSMENT`,

  `SEXUAL`, `DANGEROUS`, `ILLEGAL`, `HATE`, `SPAM`, `NON_CONSENT`, `IMPERSONATION`, `OTHER`. One report per reporter per target (`409

  ALREADY_REPORTED`). Targets you cannot see are `404`; you cannot report yourself or your own content. Limits: 20/h and 60/day per user,

  100/h per IP. At `REPORT_HIDE_THRESHOLD` distinct open reporters a dare or clip is hidden automatically (audited as `AUTO_HIDE`) until a

  moderator decides; dismissing the reports restores it. Users are never auto-hidden.

- **Holds**: content is hidden while any `ContentHold` is active (`AUTO_REPORTS`, `MODERATOR`, `STRIKE`, `SCREENING`). Dismissing reports
  releases only automatic and screening holds; a moderator restoration releases all; overturning a strike releases only the hold that
  strike created, so content hidden for any other reason stays hidden. Hiding a clip or dare voids its open jury cases (`NO_QUORUM`).
- **Moderation queue** (`moderator`): `GET /moderation/reports` is newest first with `priority` (`HIGH` for `NON_CONSENT` and `SEXUAL`; filter

  `?priority=HIGH` to work consent takedowns first; target is under an hour), `targetReportCount` and `targetHidden`. Resolving a report

  (`DISMISS`, `HIDE`, `REMOVE_AND_STRIKE`, `STRIKE_USER`) resolves every open report on the same target. `POST /moderation/takedowns` and

  `/moderation/restorations` act directly. Moderators cannot act on themselves or on staff; admins can act on staff.

- **Audit log**: every enforcement action (takedown, restore, auto-hide, strike, ban/unban, report and appeal decisions, jury open/close,

  voting revoked) writes an append-only `AuditLog` row. `GET /moderation/audit-log` is admin only.

- **Strikes**: a strike lasts 180 days. 1 active strike warns, 2 suspend for 7 days (a suspended user cannot create dares or attempts), 3 ban.

  A ban revokes all sessions and removes the user from every read path. Overturning a strike appeal also lifts a ban the strike ladder caused (never an admin ban) once active strikes are back under 3; appeals must be filed before the ban, since banned users cannot authenticate. Admins can ban and unban directly.

- **Appeals**: the completer can appeal a disputed clip once (`POST /attempts/:id/appeal`); any user can appeal a strike (`POST /appeals`,

  ids from `GET /safety/status`). A moderator upholds or overturns: a clip becomes `CONFIRMED`; a revoked strike restores its content and

  lifts a suspension it caused. Banned users cannot authenticate, so ban appeals go to the published support contact (out of band).

- **Block and mute enforcement**: blocks (both directions) and bans are excluded in every read path: feed, dares list/detail, attempts by

  id (including the dare-giver path, which previously bypassed blocks), friends, friend search, friend requests, group members and

  profiles. Hidden dares and clips are excluded from feed, dare lists, dare/attempt lookups. Mutes are one way and soft: the muted user's

  clips and dares leave your feed and dare inbox, but their profile and direct links still load, and they are never told. The matrix is

  covered by `tests/integration/safety.test.ts`.

- **Blind jury** (`/jury/*`, jurors get a minimal view: dare text, duration and signed playback only; no ids, author or giver; hidden or taken-down clips are a uniform `404`; opened by a moderator with `POST /moderation/jury-cases`): 5 jurors are drawn at random from campus-verified

  adults on the author's campus, excluding the author, the dare-giver, the dare's group members, friends of either, anyone blocked with

  either, banned/suspended users and anyone whose voting rights were revoked. Quorum is 3 votes within 48 hours. Votes are blind (a

  juror sees the clip and their own vote only; no tallies, no public votes or downvotes anywhere). Rejections need a reason code. The

  weighted majority decides, ties verify; only that outcome can mark a clip `DISPUTED`, so one rejection never changes anything, and a jury

  never claws back points. Below quorum the case ends `NO_QUORUM` with no effect. Expired cases are settled when a new case is opened on the clip, and by `POST /moderation/jury-cases/close-due` (moderator; safe for a scheduler to call).

- **Voter reputation**: each closed case records whether each juror agreed with the outcome. Weight is the smoothed agreement rate (full

  weight from 80%, floor 0.25, full weight for fewer than 5 cases); 10+ cases below 30% revokes voting rights.

- **Screening hook** (`services/screening`): a `Screening` interface with `text` and `video` parts, behind `AppContext.screen`. The shipped

  implementation is fake: a text blocklist (`BLOCK` refuses a dare with `422 CONTENT_BLOCKED`, `REVIEW` posts it and raises an automated

  report) and a pass-through video moderation. Video moderation runs when a clip becomes ready: `BLOCK` rejects it, `REVIEW` or a provider error

  posts it hidden and raises an automated report (fail closed). Replace `createScreening()` with a real provider to go live.



## Database changes

Migration `prisma/migrations/20261213000000_v2_api_auth_groups` is additive: new enums and tables (`Campus`,
`AuthIdentity`, `EmailVerification`, `Group`, `GroupMember`, `GroupInvite`, `Block`), nullable columns on `User`
(`campusId`, `emailVerifiedAt`, `eduVerifiedAt`, `dateOfBirth`, `ageConfirmedAt`, `deletedAt`) and on
`MobileRefreshToken` (`familyId`, `usedAt`, `revokedAt`, `lastUsedAt`, `deviceName`, `userAgent`), and
`User.password` becomes nullable (social-only users). The Next.js code already handled a missing password
(`lib/auth.ts` and the mobile login route check `!user.password`), and the root `npx tsc --noEmit` passes.
`Group.campusId` is `RESTRICT` (a campus with groups cannot be deleted); user-owned rows cascade; `Group.createdById`
and `GroupInvite.createdById` are `SET NULL`. Seed the campuses with `npm run seed:campuses -w @wato/api`.
The existing `Team`/`TeamMember` models are untouched; `Group` is the v2 concept.

Migration `prisma/migrations/20261214000000_v2_dares_attempts_clips` is additive (new enums and tables only, no existing table is
touched): `Dare`, `DareResponse`, `DareAttempt`, `Clip`. They are separate from the legacy `Challenge`/`Attempt` models, which the
old backend still owns; `DareAttempt` holds the v2 status (`pending/confirmed/disputed`) and `Clip` the video asset id, duration and
poster keys.

## Security review lessons applied

| Review item | In this API |
| --- | --- |
| C1, H1 compare-and-set, IDOR | Every state change is scoped to the caller in the `WHERE` (`updateMany`/`deleteMany`) and a miss is `404`. Friend accept/decline/cancel/remove, invites, sessions and group roles are tested for IDOR |
| C2 client-supplied user id | The actor always comes from the access token; ids in the body or path are only targets |
| H2, L5, L6, R1 rate limiting | Per route, per IP, per account and per user; namespaced keys; trusted-proxy aware IP; Redis-backed |
| H3 stale privileges | User and session are re-read on every request; an invalid bearer is `401` |
| H4, M-N1 refresh tokens | Atomic single use, token families, reuse detection, 15 minute access tokens, `jti`, own secret |
| H9, L8 enumeration and timing | Constant bcrypt work, uniform errors, generic register/forgot responses |
| H6, M-N4, M-N5, note 6 | Soft delete + purge stub, re-auth for deletion, no hard deletes from the API |
| M10 placeholder secrets | No defaults; production rejects placeholders and console email |
| L7 CSP | JSON-only API: `default-src 'none'` |
| L11 logging | pino redaction, request ids, no query strings, no bodies |
| M5, M7 pagination | Hard maximum page size of 50 |
| Search wildcards | `_` and `%` in search input are matched literally |

## Not done / follow-ups

- **Safety follow-ups**: public campus challenges do not exist yet, so jury cases are opened by moderators (the service is ready for the
  challenge flow); nothing calls `POST /moderation/jury-cases/close-due` on a schedule yet (expired cases are also settled when a new case opens); no real text/video moderation provider; no reporter-abuse
  scoring (repeated dismissed reports).
- **Social follow-ups**: no push notifications for comments, reactions or DMs; no group chat, message deletion or attachments; realtime
  is single-process (see above); a moderator takedown does not push `comment.removed` to open sockets (clients see it on refresh, and
  no further events for the clip are sent once it is hidden).
- **Dares/clips follow-ups**: notifications (push on dare received) are a later step.
  Orphaned uploads (an abandoned Stream slot or poster) are only cleaned when an attempt is restarted or deleted; a sweeper job is needed.
  Capture-integrity fields (duplicate-file hashing, capture timestamps) and the per-campus weekly drop are not built. Points are not
  awarded yet. The spec's 10 to 30 second clip length is configurable down to 30 seconds (`CLIP_MAX_SECONDS`) but the minimum is not enforced.
- **Avatar upload**: `POST /users/me/avatar/upload-url` returns `501`. Design: presigned PUT to a private bucket with
  server-generated random keys, size cap and content-type allow-list, magic-byte check on confirm, short-lived signed GET URLs.
- **Server-issued nonces**: the nonce is client generated and checked against the token (it binds the token to the client
  session, not against a stolen token+nonce pair). A `POST /auth/nonce` challenge would close that.
- **Purge job** is a tested function, not scheduled; it must first handle stored files and the user's challenges (M-N5).
- **Groups**: no join-request flow (`PENDING` status exists in the schema), no group avatars, no ban list, no discovery/search.
  The cross-campus rule is evaluated at join time only; turning `allowCrossCampus` off keeps existing members.
- **Friends**: no suggestions, notifications or push (needs the queue from review note 7). `GET /users/:username` is
  authenticated; there is no public web profile.
- **OpenAPI** document generation; push-token endpoints; messaging and challenges still live only in the Next.js backend.
- The Next.js web app does not know about unverified emails, `deletedAt` or blocks. Until it does, a soft-deleted
  v2 account can still log in through the old backend.
- Legacy accounts are matched by case-insensitive email (`mode: insensitive`, no functional index yet).
- Redis is covered by the fallback unit tests and the shared limiter logic, but there is no test against a real Redis.

## Demo seed (development only)

`npm run seed:demo -w @wato/api` (also `npm run db:seed`) upserts a small fake UConn campus: 12 users
(`<name>.demo@example.edu`, usernames `demo_<name>`), friendships in every state, a block, four dorm/club-style groups
(`demo-*` slugs) and 14 dares built from the template library (plus one custom dare) in every state: pending, accepted,
declined, completed, expired, awaiting confirmation, plus a disputed and a still-processing clip. Clips use fixture
stream uids (`seed-stream-*`) that the fake video provider turns into placeholder playback URLs, so the feed is populated. With `MEDIA_PROVIDER=local` and `npm run seed:media` they play real
stock videos (see "Local media").

- Idempotent: every row has a deterministic id, email or slug; reruns update in place and refresh the relative dates.
- Refuses to run when `NODE_ENV=production`.
- Needs `DATABASE_URL`. All demo accounts share one password: `DEMO_PASSWORD` (min 12 chars) if set, otherwise a random one
  that is printed once. No password literal lives in the repo.
- Tested by `tests/unit/seed-demo.test.ts` (policy, production guard) and `tests/integration/seed-demo.test.ts`
  (runs the seed twice against the CI Postgres, checks idempotency, states and feed visibility, then removes its rows).
