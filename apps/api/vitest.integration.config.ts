import { defineConfig, mergeConfig } from 'vitest/config'
import base from './vitest.config.js'

// Needs a real Postgres: TEST_DATABASE_URL (see docs/API-V2.md). Migrations are applied by the global setup.
export default mergeConfig(
  base,
  defineConfig({
    test: {
      include: ['tests/integration/**/*.test.ts'],
      globalSetup: ['tests/integration/global-setup.ts'],
    },
  }),
)
