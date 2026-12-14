# Testing

| Command | What |
|---------|------|
| `npm run test:ci` | Web unit tests (Jest, `tests/unit`) |
| `npm run test:workspaces` | `apps/api` and `packages/contracts` unit tests |
| `npm run test:integration -w @wato/api` | API integration tests; needs `TEST_DATABASE_URL` |
| `npm run lint` / `npx tsc --noEmit` | Lint and type check |
