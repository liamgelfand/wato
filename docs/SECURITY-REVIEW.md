# Security & Quality Review — current Next.js backend

Step 2 of the Wato v2 plan: review (and fix) the existing backend before its logic is ported to the new Fastify API.

- **Scope:** `app/api/**`, server actions (`app/**/actions.ts` plus the inline `'use server'` functions in `app/friends`, `app/challenge/[id]`, `app/users/[username]`), `lib/**`, `middleware.ts`, `prisma/schema.prisma`, `next.config.js`, `Dockerfile`, `docker-compose.yml`, `.env.example`, `.github/workflows/ci.yml`.
- **Line numbers** refer to the code *before* this PR (`HEAD` at review time), so they stay meaningful after the fixes land.
- **Severity:** Critical = unauthenticated or trivially exploitable takeover/data loss; High = authenticated abuse of other users' data/privileges or point/ledger integrity; Medium = limited-impact or needs preconditions; Low = hardening / hygiene.
- **Status:** `Fixed` = changed in this PR (with test where noted); `Not fixed` = reason + how to handle it in the new API.

## Summary

| Severity | Found | Fixed | Not fixed |
|---|---|---|---|
| Critical | 3 | 3 | 0 |
| High | 9 | 9 | 0 |
| Medium | 17 | 12 | 5 |
| Low | 12 | 4 | 8 |

## Findings

### Critical

| # | File:line | Finding | Status |
|---|---|---|---|
| C1 | `app/friends/page.tsx:15-36` | `acceptFriendRequest`, `declineFriendRequest`, `removeFriend` are server actions (public POST endpoints) with **no session check and no ownership check**. Anyone — even unauthenticated — who obtains a friendship id can accept requests on someone's behalf, or delete any friendship (IDOR). Accepting also grants friends-only visibility (PENDING attempts, messaging) to the attacker. | **Fixed.** Each action now requires a session and scopes the write to the caller (`addresseeId = me AND status = PENDING`; remove only if the caller is a party). `updateMany`/`deleteMany` so a foreign id is a silent no-op. |
| C2 | `app/challenge/[id]/page.tsx:20-45` | `attemptChallenge(challengeId, userId)`: the **acting user id is a client-supplied argument** (bound in the page, but callable directly). Anyone can create DRAFT attempts as any user (spam, blocks that user's real flow, pollutes feeds). Also created a duplicate DRAFT/attempt even if one already existed. | **Fixed.** Signature is now `attemptChallenge(challengeId)`; user comes from `auth()`. Re-uses an existing DRAFT and redirects to PENDING/APPROVED attempts instead of creating duplicates. |
| C3 | `app/admin/actions.ts:30-52` (+ `lib/points.ts:7-51`) | **Self-verification and points for unsubmitted attempts.** `approveAttemptAction` had no self-check and no status check, and `awardPoints` unconditionally set `APPROVED`. A moderator/admin could approve their own attempt, or approve a DRAFT/REJECTED attempt that has no proof, and mint points. `rejectAttemptAction` could also flip an already-APPROVED attempt to REJECTED while the ledger/points stayed. | **Fixed.** `awardPoints` now atomically claims the attempt with `updateMany WHERE id, userId, status = PENDING` inside the transaction and throws `AttemptNotPendingError` otherwise; `rejectPendingAttempt` is the symmetric atomic reject. Admin actions refuse self-review. Tests: `points-race.test.ts`, `api-auth-and-admin.test.ts`. |

### High

| # | File:line | Finding | Status |
|---|---|---|---|
| H1 | `lib/points.ts:7-51`, `app/api/attempts/[id]/verify/route.ts:67-100`, `app/api/moderation/attempts/[id]/route.ts:40-65` | **Review race / double decision.** Status was read, then written later without a guard. Two reviewers racing could produce VERIFY + REJECT on the same attempt (final status depends on write order, points possibly paid on an attempt that ends REJECTED) or a 500 after the vote row was already created. The `PointsLedger.attemptId` unique index prevented a double *credit* but not the inconsistent state. | **Fixed.** Atomic compare-and-set (see C3). Losers of the race get `409`. |
| H2 | `middleware.ts:23`, `middleware.ts:36` | **Rate limiting skipped for all of `/api/auth/*`**, which includes `/api/auth/mobile/login`, `/refresh`, `/register` and NextAuth credentials callback → unlimited password guessing / account creation. Also the limiter key was the raw `x-forwarded-for` header: client-appendable, so sending a random value per request minted a fresh bucket (full bypass of every limiter). | **Fixed.** Credential endpoints get 10 req/min/IP; client IP is the Nth-from-right `x-forwarded-for` entry, with N = `TRUSTED_PROXY_HOPS` (default 1; set 2 for CDN + load balancer, 0 if exposed directly); `x-real-ip` is only honoured with `TRUST_X_REAL_IP=true` (edge must overwrite it). Added per-account limiter (10 / 15 min per email) in mobile login and NextAuth `authorize`. Test: `security-helpers.test.ts`. |
| H3 | `lib/api-auth.ts:22`, `lib/mobile-tokens.ts:5`, `lib/auth-guards.ts:35` | **Stale privileges.** Bearer access tokens live 7 days and embed `role`/`username`; web sessions embed role at sign-in. A demoted moderator/admin kept full moderation rights, and a deleted account kept a working token, until expiry. An invalid Bearer token also silently fell back to the cookie session. | **Fixed.** `getApiUser` and the auth-guards re-read the user row on each request (role, username, existence); invalid Bearer → 401 (no fallback). Cost: one indexed PK lookup per request. Token TTL left at 7 days (see M-N1). Test: `api-auth-and-admin.test.ts`. |
| H4 | `lib/mobile-tokens.ts:111-142` | **Refresh-token rotation not atomic.** `findUnique` → `delete` → create: two concurrent refreshes with the same token both succeed, minting two valid token chains (a stolen token can be used in parallel with the owner indefinitely). No reuse detection. | **Fixed (atomicity).** The old row is consumed with `deleteMany` and the caller proceeds only if `count === 1`. Test: `mobile-tokens.test.ts`. **Reuse detection / token families not implemented** — needs a schema change; see N-2. |
| H5 | `app/api/attempts/upload-proof/route.ts:50-68`, `app/api/users/me/avatar/route.ts:22-36` | **Upload validation trusted the client.** MIME came from client `file.type` or file name; the stored extension came from the client file name (`path.extname(file.name)`), so a body declared `image/png` could be stored as `*.html`, `*.svg`, etc. No magic-byte check; size checked only after buffering the whole body. No upload rate limit. | **Fixed.** Extension derived from the validated MIME type; magic-byte sniffing (`jpeg/png/gif/webp/mp4/mov/webm`) must match the declared type; `file.size` pre-checked; per-user limits (30 proofs/h, 10 avatars/h); `Attempt` update conditional on `DRAFT` (no double submit). Tests: `security-helpers.test.ts`. |
| H6 | `app/api/account/route.ts:19` | **Account deletion left stored files behind** (proof images/videos, avatar) — local disk or S3 — and also orphaned proof files of other users' attempts on the deleted user's challenges (those rows cascade). Privacy/GDPR gap. | **Fixed.** Keys are collected before the cascade and deleted best-effort afterwards (`storageKeyFromUrl` + `storage().deleteFile`). `LocalStorageProvider.deleteFile` now also refuses paths outside the uploads dir. Test: `security-helpers.test.ts` (key mapping). Remaining DB-side cascade notes in M-N5. |
| H7 | `app/notifications/actions.ts:34` | **Open redirect via server action**: `openNotificationAction(id, href)` ended with `redirect(href)` on an attacker-controlled string (phishing / `javascript:`-style links). | **Fixed.** `safeInternalPath()` only allows same-origin relative paths (`/x`, not `//x`, `/\x`, absolute URLs). Test: `security-helpers.test.ts`. |
| H8 | `app/admin/actions.ts:8-28` | Admin server actions take unvalidated arguments (`reportId`, `challengeId`, `action`) — only TypeScript types. `approveChallengeAction` could re-approve a REJECTED/HIDDEN challenge (un-hiding moderated content). | **Fixed.** zod validation (`cuid`, enum) at runtime; challenge approve/reject are conditional on `PENDING_REVIEW`. The moderation API route is also now an atomic compare-and-set (`409`). |
| H9 | `lib/auth.ts:26`, `app/api/auth/mobile/login/route.ts:13` | Mobile login: body not validated (non-string `email` → Prisma error → 500; operator-style objects reach `findUnique`), and **user enumeration by timing** (unknown email returns without running bcrypt). | **Fixed.** `loginSchema` validation; bcrypt always runs (dummy hash for unknown users); per-account throttle. |

### Medium

| # | File:line | Finding | Status |
|---|---|---|---|
| M1 | `app/api/reports/submit/route.ts:9`, `app/api/friends/send-request/route.ts:9` | Used `auth()` (cookie) only → **mobile Bearer users always got 401** (functional bug: mobile cannot report or friend-request). Report also revealed existence of attempts the reporter cannot see (404 vs success) and allowed unlimited duplicate reports. | **Fixed.** `getApiUser`; reports require `canViewAttempt`, are rate-limited (10/h/user) and de-duplicated per reporter+target. |
| M2 | `app/api/friends/send-request/route.ts` | Re-sending a request after a DECLINE hit the `(requesterId, addresseeId)` unique constraint → 500. | **Fixed.** Re-opens the declined row (same direction) or replaces it (reverse direction). |
| M3 | `app/api/leaderboard/route.ts:14` | **Private accounts leaked** on the public all-time and weekly leaderboards (username, name, avatar, points). | **Fixed.** Private users are excluded except the viewer. Response shape unchanged (fewer rows). |
| M4 | `app/api/messages/[threadId]/send/route.ts:59` | Messaging allowed after the friendship ended (thread persists). | **Fixed.** Re-checks `areFriends` → `403`. |
| M5 | `app/api/messages/[threadId]/route.ts:59` | Unbounded message history per thread. | **Fixed.** Latest 500, returned oldest-first. **Pagination cursor not added** (would change API shape) → new API should paginate. |
| M6 | `app/api/feed/route.ts:49` | `category as never` → arbitrary query param reaches Prisma enum → 500. | **Fixed.** Whitelist. |
| M7 | `app/api/notifications/route.ts:14`, `app/api/challenges/trending/route.ts:9` | `limit` parsing: `NaN`/negative reach `take` → 500. | **Fixed.** Clamped 1–50. |
| M8 | `app/api/devices/route.ts:9`, `app/api/follow/route.ts:9`, `app/api/teams/route.ts:17` | Request bodies not validated with zod (arbitrary types/lengths; team names > 80 chars → DB error 500; `platform` free text). | **Fixed.** zod schemas. |
| M9 | `app/api/auth/register/route.ts:47` | Concurrent registration of the same email/username → unique violation → 500; bcrypt cost 10. | **Fixed.** `P2002` → 400; cost 12. |
| M10 | `lib/env.ts` / `.env.example:12` | `.env.example` secret (`change-me-to-a-random-32-character-string`) is **38 chars, so it passes the `min(32)` check**: copying `.env.example` to production silently signs all JWTs with a public value. | **Fixed.** Production startup rejects values containing `change-me`/`placeholder`/`test-secret`. |
| M11 | `docker-compose.yml:20` | Postgres published on **all interfaces** with default password `password`. | **Fixed.** Bound to `127.0.0.1`. |
| M12 | `docker-compose.yml:57` | Prod profile defaulted `MOBILE_CORS_DEV=true`, enabling CORS for any `localhost`/LAN origin on the production API. | **Fixed.** Default `false`; `MOBILE_CORS_ORIGINS` passed through. |
| M-N1 | `lib/mobile-tokens.ts:5` | Access token TTL 7 days (long for a bearer token); no `iss`/`aud`/`jti`, no per-token revocation. Mitigated by H3 (user re-read), not eliminated: a stolen token stays valid for 7 days for a non-deleted user. | **Not fixed.** Shortening needs the mobile client's refresh flow verified end-to-end. **New API:** 10–15 min access tokens, rotating refresh tokens with token families + reuse detection, `jti` revocation list, asymmetric keys (EdDSA) rather than the shared `NEXTAUTH_SECRET`. |
| M-N2 | `app/uploads/[...path]/route.ts:18` | **All uploads are public** to anyone with the URL (`Cache-Control: public`), including proofs of *private* accounts and PENDING attempts. URLs are `userId/attemptId.ext` (cuids, not guessable) but appear in API responses and are not revocable. | **Partly mitigated** (nosniff, `CSP: default-src 'none'; sandbox`, `Content-Disposition: attachment` for unknown types). **Not fixed:** per-request authorisation needs the viewer's auth on image loads, which `<img>`/RN `Image` don't send. **New API:** private bucket + short-lived presigned GET URLs issued by endpoints that already run `canViewAttempt`; random object keys. |
| M-N3 | `next.config.js:11` | `images.remotePatterns` allows `https://**` → the Next image optimizer is an open fetch/resize proxy (bandwidth/CPU abuse, SSRF-adjacent). | **Not fixed here** (host list depends on deployment env: S3 host, Google avatars; changing may break existing images). **New API:** serve images from own CDN/bucket domain only; allow-list hosts. |
| M-N4 | `app/api/account/route.ts:7` | Account deletion needs only a valid token + typing the username (public info). A stolen 7-day token can delete the account. | **Not fixed** (API-shape change). **New API:** require password re-entry (or recent-auth) + email confirmation. |
| M-N5 | `prisma/schema.prisma` (`User` cascades) | Deleting a user cascades to their **challenges, and through them to other users' attempts, comments, ledger rows** (points stay in `totalPoints` but ledger/attempts vanish → `totalPoints` no longer equals ledger sum). `Report.targetId` has no FK (orphans). | **Not fixed** (data-model decision). **New API:** soft-delete/anonymise users, `SetNull`/keep challenges, make `totalPoints` derived from the ledger (or reconcile job), add FK/cleanup for reports. |

### Low

| # | File:line | Finding | Status |
|---|---|---|---|
| L1 | `.github/workflows/ci.yml` | No `permissions:` block (default token scope). | **Fixed.** `contents: read`. |
| L2 | `prisma/schema.prisma` | Missing composite indexes for hot queries (`Notification(userId, read, createdAt)`, `Message(threadId, createdAt)`, `Attempt(userId, challengeId, status)`). | **Fixed.** Schema + migration `20261212000000_security_review_indexes`. |
| L3 | `app/api/attempts/upload-proof/route.ts:74` | Unlimited `taggedUsernames`. | **Fixed.** Capped at 10. |
| L4 | `lib/storage.ts:20,44` | `LocalStorageProvider.deleteFile` joined unchecked paths. | **Fixed** (path must stay inside uploads dir). |
| L5 | `lib/rate-limit.ts:13` | In-memory limiter is per process (resets on deploy, not shared across instances); falls back silently when Upstash errors (fail-open). | **Not fixed.** Config concern (`UPSTASH_*`). **New API:** Redis-backed limiter from day one, per-user *and* per-IP keys, decide explicitly on fail-open/closed. |
| L6 | `middleware.ts` | Message/friend-request limits are per IP (shared NAT users share a bucket) and `/messages` match uses `includes`. | **Not fixed.** **New API:** key authenticated routes by user id. |
| L7 | `next.config.js:26-52` | No `Content-Security-Policy`; `X-XSS-Protection` is obsolete. HSTS `preload` set unconditionally. | **Not fixed** (CSP needs nonce work for Next inline scripts; UI risk). **New API:** JSON-only API → `default-src 'none'`; web CSP with nonces. |
| L8 | `app/api/friends/send-request/route.ts`, `app/api/auth/register/route.ts:34` | Username/email enumeration via "User not found" / "Email already registered". Inherent to the product (usernames are public, friend lookup by username); email disclosure on register is the usual trade-off. | **Not fixed.** Rate limits now bound scraping. **New API:** generic registration response + email verification flow. |
| L9 | `app/.well-known/*/route.ts` | Placeholder fallbacks (`TEAMID.com.wato.app`, empty Android fingerprint) are served if env is unset, which silently breaks (or, if a real app id is reused, mis-binds) deep links. No cache headers. | **Not fixed.** **New API:** fail startup/return 404 when `IOS_APP_ID` / `ANDROID_SHA256_FINGERPRINT` are unset in production. |
| L10 | `lib/push.ts:28`, `lib/notifications.ts` | Push sent inline with no timeout and `await`ed in request paths (slow Expo → slow API); device tokens not validated as Expo tokens; tokens are re-assigned to whichever user registers them. Notification text embeds usernames only (no PII beyond that). | **Not fixed.** **New API:** queue push (job runner), validate `ExponentPushToken[...]`, handle `DeviceNotRegistered` receipts. |
| L11 | `app/api/**` (`console.error`) | Logging uses `console.error` with raw error objects (may include Prisma query params e.g. emails); `pino` exists but is unused; production build strips `console` via `compiler.removeConsole` → **errors are silent in prod**. `lib/db.ts:42` logs query params in dev. | **Not fixed.** **New API:** pino with redaction (`authorization`, `password`, `email`, `token`), request ids, no query-param logging. |
| L12 | `Dockerfile`, `.github/workflows/ci.yml:152` | Dockerfile is sound (multi-stage, non-root `nextjs` user, build ARGs are placeholders in the builder stage only, `.dockerignore` excludes `.env`). Improvements: base image not pinned by digest; no `HEALTHCHECK` in image (compose has one). CI `npm audit` is `continue-on-error`, so it never gates. | **Not fixed.** Pin digests; make audit gate on `critical` once dependencies are upgraded. |

## Things reviewed that were fine

- Path traversal in `app/uploads/[...path]`: `path.resolve` + prefix check against the uploads dir is correct (also on Windows separators); only extension-mapped types get a non-octet content type.
- `JWT` verification: HMAC-SHA256 with `timingSafeEqual`, `exp` enforced, fixed algorithm (no `alg` confusion). Refresh tokens: 256-bit random, stored as SHA-256 hash, single use. Mobile storage uses `expo-secure-store`.
- Raw SQL: only `SELECT 1` health check. Search (`challenge-search.ts`) uses Prisma `contains` (parameterised, no injection; `%`/`_` in the query are not escaped, so users can widen their own match — harmless, but the new API should escape them or use full-text search).
- IDOR checks present and correct for: message threads (participant check), attempt view/comment/react/upvote (`canViewAttempt`), proof upload (owner + DRAFT), notification `openNotificationAction` (`userId` scoped), moderator/admin permission matrix, self-review on challenge moderation, `PointsLedger.attemptId` unique.
- Private profiles: `/api/users/[username]` returns 403 and the web page 404s; friend suggestions exclude private users.
- CORS: allow-list based, no `Allow-Credentials`, dev patterns only when `NODE_ENV=development` / `MOBILE_CORS_DEV=true`.

## Dependencies (`npm audit --omit=dev`)

29 advisories: **7 critical, 19 high, 3 moderate**. Mostly transitive and clustered around four direct dependencies:

- `next` 16.1.6 (critical; fix in 16.5.1 — outside the declared range): also pulls `postcss`, `sharp` highs.
- `next-auth` / `@auth/prisma-adapter` / `@auth/core` (critical, direct).
- `prisma` + `@prisma/dev`/`@prisma/config` (high; dev-tooling transitive: `hono`, `@hono/node-server`, `effect`, `chevrotain`, `lodash`, `mysql2`…).
- `zod` < 4.6.6 (high: memory exhaustion on oversized constrained collections) — `npm audit fix` available.
- `@aws-sdk/xml-builder` / `fast-xml-parser` (critical), `cross-spawn` (critical), `nanoid`, `defu`, `source-map-js` (high).

**Not fixed in this PR** (upgrades are risky/unrelated to code review and several need `--force`/major bumps; lockfile churn would drown the review). **Recommended:** a dedicated dependency PR: `npm audit fix` (zod, nanoid, source-map-js, cross-spawn, AWS SDK), bump `next` to ≥ 16.5.1, re-evaluate `next-auth` v5 beta (the new Fastify API will not use it; only the web app keeps it). The Fastify API should start from current versions and run `npm audit --audit-level=high` as a gating CI step.

## API behaviour changes made by fixes

No response *shapes* changed. Status-code / behaviour changes:

- `POST /api/attempts/[id]/verify`, `POST /api/moderation/attempts/[id]`: `409` when the attempt was already reviewed (previously `500`/inconsistent). `POST /api/moderation/challenges/[id]`: `409` on a concurrent decision.
- `POST /api/messages/[threadId]/send`: `403` once the participants are no longer friends.
- `POST /api/auth/mobile/login`, `/api/auth/register`, `/api/auth/mobile/refresh`: `429` when rate limited (previously unlimited). Login with a non-string/invalid email is `400`.
- `POST /api/attempts/upload-proof`, `POST /api/users/me/avatar`: new `400` when file content doesn't match its type; `429` upload limits; stored extension now follows the MIME type (existing files unaffected).
- `POST /api/reports/submit`, `POST /api/friends/send-request` now accept Bearer tokens (bug fix); reports on attempts the caller cannot view return `404`; duplicate open reports return `201` without creating another row; reports `429` over 10/h.
- `GET /api/leaderboard?scope=public`: private accounts (other than the caller) omitted.
- Any Bearer-authenticated route: an invalid/expired Bearer token is `401` even if a cookie session exists; role/username in `getApiUser` are the **current** DB values.
- Production startup fails if `NEXTAUTH_SECRET` looks like a placeholder.
- `docker-compose.yml`: DB port bound to loopback; `MOBILE_CORS_DEV` defaults to `false`.

## Notes for the Fastify port

1. Keep the **compare-and-set** pattern for every state transition (attempt review, challenge review, friend-request accept) and put the ledger write in the same transaction; add a CHECK/trigger or reconcile job so `User.totalPoints = SUM(PointsLedger.points)`.
2. One auth plugin; resolve the user from the DB (or a short-TTL cache) on every request; role-based `preHandler` guards declared per route (no route should be reachable without an explicit `public: true`).
3. Validate every route with a schema (params, query incl. pagination limits, body); never accept a user id from the client.
4. Uploads: validate by magic bytes, derive extension/content-type server side, random keys, private bucket + presigned URLs, size limit at the streaming layer (not after buffering), `Content-Disposition`/`nosniff` on anything proxied.
5. Rate limits: Redis, keyed by user id and IP; stricter on auth, upload, report, message and friend endpoints; use the proxy-appended IP (`trustProxy` hop count), never the raw header.
6. Account deletion: soft-delete + async purge job that removes files and tokens; require re-authentication.
7. Notifications/push through a queue with Expo receipt handling.

## Follow-up fixes (review round 2)

| # | Finding | Status |
|---|---|---|
| R1 | **Shared rate-limit buckets.** `auth:<ip>` was one bucket for login, register and refresh; `message:<ip>` covered both sending messages and creating threads. | **Fixed.** `rateLimitKey(action, subject)` (`rl:<action>:<subject>`) used by every limiter: per-endpoint auth buckets, separate `message-send` / `message-thread`, `upload-proof-user`, `upload-avatar-user`, `report-submit-user`, `create-challenge-ip`, `friend-request-ip`, `api-general-ip`. `login-account` is deliberately shared by web and mobile login (same account, same budget). Tests: `security-helpers.test.ts`, `routes-hardening.test.ts`. |
| R2 | **Stray `VerificationVote`.** The vote was inserted before the claim; a reviewer who lost the race (409) or hit an error left a vote row behind, which then blocked them with "already reviewed". | **Fixed.** `awardPoints` / `rejectPendingAttempt` take an in-transaction callback; the vote is written in the same transaction as the successful claim, so a failed claim or failed insert rolls everything back. Concurrent duplicate vote (`P2002`) → 400. Tests: `points-race.test.ts`, `routes-hardening.test.ts`. |
| R3 | **Unguarded decoding.** `decodeURIComponent` in `storageKeyFromUrl` (account deletion) threw on malformed `%` sequences; `request.json()` threw (→ 500) on malformed bodies in ~12 routes; refresh accepted non-string tokens. | **Fixed.** `safeDecode`, `readJsonBody` (malformed → schema validation → 400), refresh validates type (400). JWT decoding was already wrapped; tests added to lock in `null` for malformed tokens. |

## Verification

- `npm run test:unit` — 13 suites / 99 tests pass (5 new suites: `security-helpers`, `points-race`, `mobile-tokens`, `api-auth-and-admin`, `routes-hardening`).
- `npm run lint` — 0 errors (17 pre-existing warnings, none in new code).
- `npx tsc --noEmit` — clean.
- `npm run test:integration` — **the local Postgres was not reachable** (`password authentication failed for user "postgres"` on `localhost:5433`), so the DB-backed tests self-skip; the suite "passes" only vacuously. Not independently verified against a database.
- `npm run build` — **could not be verified in this worktree**: Turbopack aborts with `Symlink node_modules is invalid, it points out of the filesystem root` (the worktree's `node_modules` is a link to the main checkout). This is an environment limitation, not a code error; run it in the main checkout / CI.
- New Prisma migration `20261212000000_security_review_indexes` was validated with `prisma validate` but **not applied** to a database.
