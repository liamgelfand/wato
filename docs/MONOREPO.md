# Monorepo layout (Wato v2, step 1)

The repo is an npm workspaces monorepo, added alongside the existing code.
Nothing was moved or removed.

```
apps/api              Fastify + TypeScript API (@wato/api)
packages/contracts    Shared zod schemas and inferred types (@wato/contracts)
app/ components/ lib/ prisma/ ...   Existing Next.js app (unchanged, at the root)
mobile/               Existing Expo app (unchanged, NOT a workspace; own lockfile)
```

## Commands (from the repo root)

| Command | What it does |
| --- | --- |
| `npm install` | Installs root + workspaces |
| `npm run dev:api` | Runs the API with `tsx watch` (port 4000) |
| `npm run build:workspaces` | Builds contracts, then the API (`dist/`) |
| `npm run typecheck:workspaces` | Typechecks both packages (build contracts first) |
| `npm run test:workspaces` | Runs the API unit tests (no database) |
| `npm run test:integration -w @wato/api` | API integration tests; needs `TEST_DATABASE_URL` (see API-V2.md) |
| `npm run lint` | Existing lint, now also covering `apps` and `packages` |
| `npm run dev` / `build` / `test:unit` | Existing Next.js scripts, unchanged |

## API environment variables

See [API-V2.md](./API-V2.md#environment-variables) for the full table. The API now requires `DATABASE_URL`,
`JWT_ACCESS_SECRET` and `CODE_HASH_SECRET` (no defaults). There is deliberately no `.env.example` file.

## API structure

- `src/config` env parsing
- `src/plugins` Fastify plugins (helmet, CORS, rate limiting)
- `src/routes` route modules (auth, users, friends, blocks, groups; see API-V2.md)
- `src/services`, `src/lib` business logic, Prisma/Redis/rate-limit helpers
- `src/app.ts` builds the app (used by tests via `inject`); `src/server.ts` starts it with graceful shutdown on SIGINT/SIGTERM

`@wato/contracts` is consumed from its built `dist/`. `npm run dev:api` rebuilds it
automatically (`predev`), and Vitest aliases it to source so tests need no prior
build. Run `npm run build -w @wato/contracts` yourself before typechecking or
building the API. Changes to contracts while `dev:api` is running need a rebuild.

## Intentionally not done yet

- Prisma schema and migrations stay at the root and are shared by Next.js and the API (see API-V2.md)
- `mobile/` is not moved into `apps/` and not a workspace
- The Next.js app is not moved or migrated; the root `tsconfig.json` excludes `apps` and `packages`
- Docker image still builds only the Next.js app (the Dockerfile just copies the workspace manifests so `npm ci` works)
- Vitest is pinned to 3.x because Vitest 5 requires Node 22+, and the repo supports Node >=20.11
