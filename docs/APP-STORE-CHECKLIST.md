# App Store and Google Play checklist

What the code and config already cover, and what the owner must do by hand. Nothing here is legal advice.

## Done in the repo

| Requirement | Where | Status |
| --- | --- | --- |
| Bundle id / package `com.wato.app` | `mobile/app.json` | Done. Change both if you register a different id (also `APPLE_CLIENT_IDS`, `IOS_APP_ID`, `ANDROID_PACKAGE`) |
| Camera, microphone, photo purpose strings | `mobile/app.json` (`expo-camera`, `expo-image-picker` plugins) | Done, plain-language, one per permission |
| Android permissions limited to what is used | `mobile/app.json` (`CAMERA`, `RECORD_AUDIO`, `POST_NOTIFICATIONS`; storage and overlay blocked) | Done |
| iOS privacy manifest (`PrivacyInfo.xcprivacy`) | `mobile/app.json` `ios.privacyManifests` | Done: no tracking, required-reason APIs, collected data types (email, name, user id, photos/videos, audio, other user content, device id for push). Re-check after adding any SDK, and check third-party SDK manifests in the build |
| Encryption export declaration | `ITSAppUsesNonExemptEncryption: false` | Done (HTTPS only). Confirm with your own review |
| Sign in with Apple next to Google | `mobile/components/auth/social-buttons.tsx`, `lib/auth/providers.ts`, API `POST /auth/apple` | Done in code. Needs the Apple Developer setup below |
| In-app account deletion (Guideline 5.1.1(v)) | Settings > Delete account: emailed code + password (if set) | Done. Server soft-deletes immediately; hard purge job is a stub, see "Not done" |
| Report, block, mute (Guideline 1.2) | Clip menu (report, block), profile (report, block), comments and DMs (report), Blocked users list | Done. Reports reach `POST /reports` and the moderation queue |
| Published contact for takedowns | `/safety`, `/support` web pages (`safety@wato.app`, `support@wato.app`) | Done in code. The mailboxes must exist |
| 18+ gate | Date of birth at sign-up and for social sign-in; `/age-confirm` for older accounts; server rejects under 18 | Done |
| Links to Terms and Privacy Policy | Sign-up and onboarding ("By continuing..."), Settings > About | Done. They open `https://wato.app/terms` and `/privacy` (override with `EXPO_PUBLIC_WEB_URL`) |
| Universal / App Links | `associatedDomains`, Android intent filter, web `.well-known` routes | Config done; needs real team id and fingerprint, below |
| EAS build profiles | `mobile/eas.json`: `development`, `preview`, `production` (auto-increment, app bundle) | Done. API hostnames are placeholders |
| Store credentials kept out of git | `.gitignore` covers `*.p8`, `*.jks`, service account JSON, `google-services.json` | Done |
| CI | `.github/workflows/ci.yml`: install, lint, typecheck, API + web + mobile tests, Postgres integration tests, Prisma migration check, boot smoke test, `npm audit` (non-blocking) | Done |

## Owner must do (cannot be done in code)

### Accounts and identifiers
- [ ] Apple Developer Program membership; register App ID `com.wato.app` with **Sign in with Apple** and **Associated Domains**.
- [ ] Google Play Console developer account (identity verification takes days); create the app.
- [ ] App Store Connect: create the app record, copy its numeric id into `mobile/eas.json` (`submit.production.ios.ascAppId`).
- [ ] `eas login`, `eas init` (writes the EAS project id), `eas credentials` for iOS distribution cert and provisioning, Android upload key (EAS can generate and hold them).
- [ ] Google Cloud: OAuth client ids for iOS, Android (SHA-1 of the upload/app-signing key) and web. Set `EXPO_PUBLIC_GOOGLE_CLIENT_ID_IOS|ANDROID|WEB` as EAS environment variables, and the same ids in the API's `GOOGLE_CLIENT_IDS`.
- [ ] API: `APPLE_CLIENT_IDS=com.wato.app` (the API refuses to boot in production without it).
- [ ] Play: service account with release access; save its JSON locally as `mobile/play-service-account.json` (git-ignored) for `eas submit`.

### Domains and deep links
- [ ] Own `wato.app` (or change the host in `mobile/app.json`, `mobile/eas.json`, `EXPO_PUBLIC_WEB_URL`).
- [ ] Web env: `IOS_APP_ID=<TEAMID>.com.wato.app`, `ANDROID_PACKAGE`, `ANDROID_SHA256_FINGERPRINT` (Play app-signing certificate). Verify `/.well-known/apple-app-site-association` and `assetlinks.json` serve real values.
- [ ] Replace the placeholder API hosts in `mobile/eas.json` (`api.wato.app`, `api-staging.wato.app`) with the real ones.
- [ ] Create the mailboxes `support@`, `safety@`, `privacy@` and monitor them: takedown requests need a quick response.

### Legal (needs a lawyer)
- [ ] Terms and Privacy Policy on the web are **drafts with bracketed placeholders** (`[legal entity name, address]`, dates). Have them reviewed (Connecticut, Quebec Law 25, PIPEDA, US state laws) and remove the "(draft)" titles.
- [ ] Confirm the stated 30-day deletion window matches reality (purge job below).
- [ ] Decide DMCA / takedown handling, content licence terms for clips, and consent rules for people appearing in clips.
- [ ] Review the dare policy against Apple's physical-harm and UGC rules (Guideline 1.2, 1.1.4) and Google's UGC policy.

### Store listings
- [ ] App Store Connect **App Privacy** answers. Match the privacy manifest: data collected and linked to the user (email, name, user id, photos/videos, audio, other user content, device id for push); **not** used for tracking; purposes: app functionality. Add crash/diagnostic data if Sentry is enabled (not linked to identity in our reports).
- [ ] Google Play **Data safety** form: same data types; encrypted in transit (yes); users can request deletion (yes, in app: Settings > Delete account, and a deletion URL on the web, see below); data not shared with third parties except processors (Cloudflare, Resend, Expo push, Sentry if enabled).
- [ ] Play requires a **web URL for account deletion** in the Data safety form: publish one (e.g. a section on `/support` explaining in-app deletion and a contact route) and check it exists.
- [ ] Age rating questionnaires. Expect 17+/18+ (user-generated content, mild to realistic violence/dares). Play content rating (IARC) too.
- [ ] Privacy Policy URL (`https://wato.app/privacy`) and Support URL (`/support`) in both consoles.
- [ ] Screenshots (6.9" and 6.5" iPhone, plus iPad because `supportsTablet` is true, or set it false), app icon 1024x1024, feature graphic for Play, description, keywords, category.
- [ ] **App icon and splash images are not in the repo** (`mobile/app.json` has no `icon`, `adaptiveIcon`, or splash image). Add `icon`, `android.adaptiveIcon`, `splash.image` assets before building.
- [ ] Review notes: a demo account (email + password, already age-verified), explanation of report/block and moderation, how to reach the camera features, and that Sign in with Apple is offered.
- [ ] Export compliance and content rights answers; Play target audience (18+ only, not designed for children).
- [ ] Push: Apple APNs key uploaded to EAS; Firebase project and `google-services.json` for Android FCM if you ship push on Android (git-ignored path in `.gitignore`).

### Before first submission
- [ ] Run a production-like staging API (see [RUNBOOK.md](RUNBOOK.md)), build with `eas build --profile preview`, and test on real devices: sign up with email, Apple, Google; film, upload, post; report and block; delete the account; open a shared `/d/<id>` link.
- [ ] Moderation staffing: someone must work the report queue and takedown mailbox from day one.
- [ ] Production `eas build --profile production` then `eas submit --profile production`.

## Not done in code (known gaps)

- **Hard purge of deleted accounts**: `apps/api/src/jobs/purge-deleted-users.ts` is a stub and is not scheduled. Deleted accounts are soft-deleted and hidden; stored files are not yet removed and the dare cascade is undecided ([SECURITY-REVIEW.md](SECURITY-REVIEW.md) H6, M-N5). Finish and schedule it before launch.
- **Dependency advisories**: `npm audit` reports high and critical findings (web `next`/`next-auth`, Prisma tooling, others). CI does not block on it; plan a dependency PR before launch ([SECURITY-REVIEW.md](SECURITY-REVIEW.md)).
- **`mobile/scripts/check-contrast.mjs`** fails to run (imports an export that does not exist), so it is not in CI.
- **Single API instance**: realtime fan-out is in-memory (no Redis pub/sub yet).
- **Tablet**: `supportsTablet` is still `true` (unchanged); layouts have not been checked on iPad.
- **Android notifications** need an FCM setup before push works there.
- Error reporting has no source maps or release health; add `@sentry/react-native` to the app later if you want crash reports from devices (this PR only covers the API).
