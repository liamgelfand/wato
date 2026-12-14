import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { buildApp } from '../../src/app.js'
import { testEnv } from '../helpers.js'

describe('docs/API-V2.md', () => {
  it('documents every registered route and declares an auth level for each', async () => {
    const doc = readFileSync(fileURLToPath(new URL('../../../../docs/API-V2.md', import.meta.url)), 'utf8')
    const app = await buildApp(testEnv())
    try {
      expect(app.routeTable.length).toBeGreaterThan(30)
      for (const route of app.routeTable) {
        expect(doc, `${route.method} ${route.url} missing from docs/API-V2.md`).toContain(`\`${route.method} ${route.url}\``)
        expect(['public', 'user', 'adult', 'moderator', 'admin']).toContain(route.auth)
      }
    } finally {
      await app.close()
    }
  })
})
