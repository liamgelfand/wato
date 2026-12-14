# Web (Wato v2, step 9)

The old Next.js product UI and its `app/api` routes were removed; `mobile/` and `apps/api` replace them.
What remains is a small Next.js app at the repo root:

| Route | Purpose |
|-------|---------|
| `/` | UConn-first landing page, waitlist form, store buttons ("Coming soon" until `NEXT_PUBLIC_*_STORE_URL` is set) |
| `/privacy`, `/terms` | DRAFT legal pages pending legal review (18+, UGC, moderation, CT / Quebec / PIPEDA placeholders). `/legal/*` redirects here |
| `/safety` | Community guidelines and dare policy |
| `/support` | Contact addresses |
| `/d/[id]` | Share-link clip preview: OpenGraph tags, `wato://d/[id]` deep link, store fallback. `noindex` |
| `/.well-known/apple-app-site-association`, `/.well-known/assetlinks.json` | Universal Link and App Link association, claiming `/d/*` |
| `POST /api/waitlist` | Email capture into `WaitlistEntry` (rate limited, honeypot, idempotent) |
| `GET /api/health` | Container health check |

## Placeholders to replace before launch

- `IOS_APP_ID` (defaults to `TEAMID.com.wato.app`), `ANDROID_PACKAGE`, `ANDROID_SHA256_FINGERPRINT`.
- Store URLs, `@wato.app` contact addresses in `lib/site.ts`, and all bracketed text in the legal pages.
- `mobile/app.json` must declare the same associated domain and intent filter for `/d/*`.

## Clip previews

`lib/clip-preview.ts` reads `GET ${WATO_API_URL}/v1/clips/:id/preview` (not built yet; planned with step 4). Without it,
or on any error, `/d/[id]` renders a generic invite. The response is validated with zod and only `https` thumbnails are used.

## Kept for the API

`prisma/`, `lib/db.ts`, `lib/logger.ts`, `lib/rate-limit.ts` (web waitlist); the v1 seed was replaced by `apps/api/src/scripts/demo-data.ts`.
