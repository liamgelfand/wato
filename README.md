# Wato

Dare your friends, film it, send the clip. See [docs/SPEC-V2.md](docs/SPEC-V2.md).

| Path | What |
|------|------|
| `app/`, `components/`, `lib/` | Web: landing, legal, safety, support, `/d/[id]` clip share pages, `.well-known` files, waitlist API ([docs/WEB.md](docs/WEB.md)) |
| `apps/api` | Standalone Fastify API ([docs/API-V2.md](docs/API-V2.md)) |
| `packages/contracts` | Shared zod schemas |
| `mobile/` | Expo app |
| `prisma/` | Schema and migrations shared by web and API |

## Development

```bash
cp .env.example .env
npm install
npm run docker:db && npm run db:migrate
npm run dev            # web at http://localhost:3000
npm run dev:api        # API
```

## Checks

```bash
npm run lint && npx tsc --noEmit && npm run test:ci
```
