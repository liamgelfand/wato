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
| `npm run test:workspaces` | Runs the API Vitest suite |
| `npm run lint` | Existing lint, now also covering `apps` and `packages` |
| `npm run dev` / `build` / `test:unit` | Existing Next.js scripts, unchanged |

## API environment variables

Env is validated with zod at startup (`apps/api/src/config/env.ts`). All
variables are optional and have defaults; the values below are safe
placeholders, not secrets. There is deliberately no `.env.example` file.

| Variable | Description | Default |
| --- | --- | --- |
| `NODE_ENV` | `development`, `test` or `production` (development enables pino-pretty) | `development` |
| `HOST` | Interface to bind | `0.0.0.0` |
| `PORT` | Port to listen on | `4000` |
| `LOG_LEVEL` | pino level: `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent` | `info` |
| `CORS_ORIGINS` | Comma-separated allowed origins; empty means no cross-origin access. Set e.g. `http://localhost:8081` to allow the Expo web client | empty (none) |
| `RATE_LIMIT_MAX` | Max requests per window per client | `100` |
| `RATE_LIMIT_WINDOW` | Rate limit window | `1 minute` |

Future credentials must never be committed; document them in
this table by name only.

## API structure

- `src/config` env parsing
- `src/plugins` Fastify plugins (helmet, CORS, rate limiting)
- `src/routes` route modules (only `/health` for now)
- `src/app.ts` builds the app (used by tests via `inject`); `src/server.ts` starts it with graceful shutdown on SIGINT/SIGTERM

`@wato/contracts` is consumed from its built `dist/`. `npm run dev:api` rebuilds it
automatically (`predev`), and Vitest aliases it to source so tests need no prior
build. Run `npm run build -w @wato/contracts` yourself before typechecking or
building the API. Changes to contracts while `dev:api` is running need a rebuild.

## Intentionally not done yet

- No database layer, Prisma stays at the root and is used only by Next.js
- No auth logic or routes beyond `/health` (the auth schemas exist only as contracts)
- `mobile/` is not moved into `apps/` and not a workspace
- The Next.js app is not moved or migrated; the root `tsconfig.json` excludes `apps` and `packages`
- Docker image still builds only the Next.js app (the Dockerfile just copies the workspace manifests so `npm ci` works)
- Vitest is pinned to 3.x because Vitest 5 requires Node 22+, and the repo supports Node >=20.11
