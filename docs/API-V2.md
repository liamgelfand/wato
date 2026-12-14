# Wato v2 API (`apps/api`)

Step 3 of the Wato v2 plan: database layer, auth, users, friends, blocks and groups for the standalone
Fastify API. The Next.js app, `mobile/` and the old backend are unchanged and share the same Postgres
schema (`prisma/schema.prisma`, the single source of truth).

## Contents

- [Running it](#running-it)
- [Environment variables](#environment-variables)
- [Running the tests](#running-the-tests)
- [Conventions](#conventions)
- [Route table](#route-table)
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
npm run seed:campuses -w @wato/api   # idempotent: UConn + McGill (prisma/seed.ts is not touched)
npm run dev:api                      # port 4000, console email provider (codes are printed to stdout)
```

The API uses Prisma 7 with the `pg` adapter, wired like the root `lib/db.ts` (`apps/api/src/lib/db.ts`).

## Environment variables

Validated with zod at startup (`apps/api/src/config/env.ts`); the process refuses to start on invalid
values. Names and safe placeholders only; there is deliberately no `.env.example` file. Secrets have
**no defaults**.

| Variable | Required | Description | Placeholder / default |
| --- | --- | --- | --- |
| `NODE_ENV` | no | `development`, `test`, `production` | `development` |
| `HOST`, `PORT` | no | Bind address and port | `0.0.0.0`, `4000` |
| `LOG_LEVEL` | no | pino level | `info` |
| `CORS_ORIGINS` | no | Comma-separated allowed origins; empty = none | empty |
| `TRUST_PROXY_HOPS` | no | Reverse proxies in front of the API (0 = exposed directly). The client IP is the address the nearest trusted proxy saw; the raw `x-forwarded-for` is never trusted beyond this | `0` |
| `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW` | no | Global per-IP backstop | `100`, `1 minute` |
| `DATABASE_URL` | **yes** | Postgres connection string | `postgresql://USER:PASSWORD@HOST:5432/wato` |
| `REDIS_URL` | no | Shared rate-limit store. In-memory when unset (per process) | `redis://HOST:6379` |
| `JWT_ACCESS_SECRET` | **yes** | HS256 key for access tokens, min 32 chars. Must not be `NEXTAUTH_SECRET` | 32+ random chars |
| `CODE_HASH_SECRET` | **yes** | HMAC key for emailed codes, min 32 chars, must differ from the JWT secret | 32+ random chars |
| `JWT_ISSUER`, `JWT_AUDIENCE` | no | Token `iss` / `aud` | `wato-api`, `wato-mobile` |
| `ACCESS_TOKEN_TTL_SEC` | no | 60 to 3600 | `900` (15 min) |
| `REFRESH_TOKEN_TTL_DAYS` | no | Idle lifetime of a refresh token | `30` |
| `BCRYPT_COST` | no | 4 to 15 (tests use 4) | `12` |
| `APPLE_CLIENT_IDS` | for Apple sign-in | Comma-separated accepted audiences: iOS bundle id, Services id for web | `com.example.app` |
| `GOOGLE_CLIENT_IDS` | for Google sign-in | Comma-separated OAuth client ids (iOS, Android, web) | `1234-abc.apps.googleusercontent.com` |
| `EMAIL_PROVIDER` | no | `console` (dev only, rejected in production) or `resend` | `console` |
| `RESEND_API_KEY`, `EMAIL_FROM` | with `resend` | Resend API key and sender | `re_xxx`, `Wato <no-reply@example.com>` |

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
- **Auth level is mandatory** on every route definition: `public`, `user` (valid access token) or `adult`
  (also requires an 18+ confirmation). The access token is re-checked against the database on every request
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
`/health` is the unauthenticated liveness probe. Limits shown are the per-route rules (`by ip` / `by user`).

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
| `GET /users/:username` | user | Public profile (404 if missing, deleted or blocked in either direction) | 200 | profile-view-user: 120/60s per user |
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
| `GET /health` | public | Liveness | 200 | global per-IP |

Request/response shapes live in `packages/contracts/src` (`auth.ts`, `user.ts`, `friend.ts`, `group.ts`, `common.ts`).
There is no generated OpenAPI document yet; the contracts are the schema source.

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
