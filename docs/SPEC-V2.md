# Wato v2: Product & Architecture Spec

Status: DRAFT for review. Nothing in this document has been built.

## 1. Product

**One line:** Dare your friends, film it, and make the clip people text each other about.

**Audience:** College students and friend groups. Launch at one campus and saturate it before expanding.

**Core loop**
1. A friend dares you (direct dare, group dare, or the weekly drop).
2. You get a push notification and have a time window to do it.
3. You film it in the in-app camera (no gallery uploads), 10-30 seconds.
4. The clip posts to the group. Friends react live.
5. The clip is shareable out of the app (iMessage, Instagram Stories, TikTok) with a watermark and a deep link.
6. The best clips of the week are surfaced per group and per campus.

**Retention mechanics**
- Dares from friends arrive as pushes. The social obligation is the pull.
- Weekly drop plus live "dare nights" (event-driven; daily streaks suit this app poorly).
- Group and campus rivalries (dorm vs. dorm, school vs. school), with weekly seasons.
- A memories archive per group.

**Growth loop:** a shared clip carries a deep link, which opens a web preview and then the app store. Invites are tied to groups, and a dare to a non-user is an invite.

## 2. Feature cut list

| Keep and rework | Drop for v2 | Defer |
|---|---|---|
| Friends and groups | Teams (replaced by groups) | Public explore |
| Dares (direct, group, weekly drop) | Badges | Challenge chains |
| Video proof and feed | Mod-only verification as the default path | Campus-wide public challenges |
| Reactions (live) | Public upvotes and downvotes | AI pre-screen as a safety helper |
| Comments (short, per clip) | Browser/desktop UI | Direct messages (only if needed to discuss a clip) |
| Push notifications | Follow model | Monetization |
| Reports, block, takedown | OTA update setup | |
| Moderation and admin tooling | | |

## 3. Trust, abuse and safety

**Verification (anti-troll)**
- No public downvotes. Only reactions are public.
- Group dares: the dare-giver confirms completion. The completer can appeal.
- Public campus challenges: a random jury of 3-5 with blind votes. Rejections require a reason code.
- Verification is a signal, not a gate. One rejection never claws back points. Points are held pending.
- Voter reputation: voters who frequently diverge from consensus lose weight, and repeat abusers lose voting rights.
- Capture integrity: in-app camera only, timestamps, duplicate-file hashing.

**Dare safety**
- Banned categories: alcohol and drug consumption, dangerous stunts, harassment, nudity, filming non-consenting people.
- AI plus human screen on user-written dares before they go public. Direct dares inside a private group are screened by a lightweight classifier and reports.
- Age: 18+, verified with a `.edu` email for campus features.
- Consent: a clip that features another person can be flagged by that person for fast takedown. Target takedown time is under 1 hour.
- App Store guideline 1.2 requirements: report, block, content filtering, and a published contact for takedowns.

## 4. Architecture

**Monorepo (TypeScript end to end)**
```
apps/
  mobile/    Expo (iOS and Android), expo-router, Reanimated, Gesture Handler
  api/       Fastify or Hono, standalone, stateless
  web/       Landing page, legal pages, share-link preview, .well-known
packages/
  contracts/ Shared zod schemas and types (API contract)
  db/        Prisma schema and migrations
```

**Services**
- Postgres (managed), Redis (rate limits, queues, presence), BullMQ workers.
- Cloudflare R2 for object storage.
- Cloudflare Stream or Mux for video transcoding, thumbnails and playback.
- WebSockets for live reactions and presence.
- Expo push for notifications.

**Auth:** replace NextAuth with an owned token flow (short-lived access JWT plus rotating refresh tokens, already modeled by `MobileRefreshToken`). Add Sign in with Apple (required by the App Store if any third-party login exists), Google, and `.edu` email verification. Passwords are optional.

**Migration approach:** keep `prisma/schema.prisma` as the base and evolve it. Port `lib/` business logic into `apps/api`. Web UI pages in `app/` are removed. Existing `app/api` routes are ported route by route with tests.

## 5. Data model changes

- Add: `Group`, `GroupMember`, `Dare` (replaces much of `Challenge` for direct dares), `Campus`, `WeeklyDrop`, `ClipShare`, `Block`, `Consent/Takedown` request, and voter reputation fields.
- Change: `Attempt` gets video asset id, duration, capture-integrity fields, and a `pending/confirmed/disputed` status.
- Remove: `Account`, `Session`, `VerificationToken` (NextAuth), `Follow`, `Team`/`TeamMember` (replaced by groups), `AttemptUpvote`, `AttemptCommentUpvote`.
- Revisit: `PointsLedger` (points are held pending until confirmation) and `FeedImpression` (feed ranking).

## 6. Seed data

Rewrite `prisma/seed.ts` and `prisma/demo-proofs.ts` around one believable campus:
- ~40 users with realistic names, usernames and avatars, grouped into friend groups and dorms.
- ~60 dares across the allowed categories, written in a natural voice.
- Real short video clips and thumbnails, not placeholders.
- A week of activity: reactions, comments, a weekly drop, and a leaderboard with plausible spread.
- Edge cases: a disputed clip, a reported clip, a blocked user, a pending dare.

## 7. UI direction (mobile)

- Video-first feed. Native navigation and gestures.
- Tactile: haptics, spring animations, instant-feeling capture.
- One accent color, a tight type scale, no generic cards, no gradients or emoji decoration.
- Designed and checked at 60fps on a mid-range Android device, not just a recent iPhone.

## 8. Plan (each item is one task and one PR, merged before the next)

1. Monorepo scaffold and shared contracts.
2. Security and code review of the existing backend, with fixes (so we port clean code).
3. API service: auth, users, groups, friends.
4. Dares, attempts, video pipeline, feed.
5. Reactions, comments, realtime, notifications.
6. Safety: reports, blocks, takedown, jury, reputation.
7. Seed data rewrite.
8. Mobile redesign: capture flow and feed first, then the remaining screens.
9. Web landing and share-link pages. Remove the old web UI.
10. Hardening: tests, CI, observability, App Store readiness.

## 9. Decisions and open questions

Decided:
- Direct messages (1:1 and group chat) and live comments are in v1. Both need report, block and moderation tooling from day one. This moves DMs out of the "Defer" column.
- API framework: Fastify (Node server, WebSockets and long-running workers are first-class).

Leaning, pending confirmation:
- Video: Cloudflare Stream (see chat trade-off notes; verify current pricing before committing).
- Age: 18+ as the simplest rule. It is not strictly required by law, but under-18 users add legal and safety obligations.
- Launch: one campus first (UConn recommended), McGill second, with a UConn vs. McGill rivalry as a feature.

Open:
- Monetization: selling user data is not planned. Alternatives are sponsored dares, cosmetics and premium groups. Needs a decision and legal review before launch.
- Privacy compliance for both countries (Connecticut Data Privacy Act, Quebec Law 25, PIPEDA). Needs a lawyer, not just us.

## 10. Research-driven additions

Source: competitor and store-policy research (Duolingo, Gas, Apple App Review 1.2, Google Play UGC policy). BeReal, Strava, Locket and the growth tactics are background knowledge and need verification.

Safety and store readiness:
- Before the first store submission: report, block, mute, a moderation queue, in-app terms acceptance before creating or uploading, and a published contact address.
- Filter before posting: automated text and video screening plus a human queue for flagged clips.
- Dare policy enforced at creation: ban illegal, dangerous, sexual, hazing and alcohol-chugging dares and anything involving non-consenting people. Offer a template library and check custom dares. Apple's physical-harm rules are the biggest review risk.
- Declining a dare is never public and never penalised.
- Strong `.edu` and 18+ verification plus per-device account rate limits (Gas was criticised for weak verification).

Retention and growth:
- Few, high-signal notifications: dare received, dare completed, a friend's reply. No generic nagging.
- Home-screen widget showing a pending dare or a friend's latest clip.
- Streaks count dares completed, not dares posted, with daily reward caps so nobody is pushed to escalate. Prefer weekly group goals.
- Groups are the core unit. Seed 5-10 pre-formed UConn groups, then track group-level week-4 retention before adding campuses.
- Social rewards (for example unlocking group dares), not discounts.
- Every shared dare works for non-users: a web clip page, Universal Links and App Links, and deferred deep links into the right dare after install.

Mobile UI:
- Open to the camera or the dare inbox. Hold-to-record, trim and caption in under 5 seconds, non-blocking upload progress.
- Vertical paged feed, muted autoplay, next clip preloaded, 30-60 second cap, on-device compression.
- Light haptics and spring motion; respect Reduce Motion. Empty states that prompt action.
