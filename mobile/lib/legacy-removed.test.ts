import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const SKIP = new Set(['node_modules', '.expo', 'dist'])

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return []
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(tsx?|js)$/.test(name) && !name.endsWith('.test.ts') ? [path] : []
  })
}

/** Every screen must go through the v2 client and session manager; nothing may read tokens itself. */
describe('pre-v2 auth paths are gone', () => {
  const files = sources(root)
  const banned: Array<[string, RegExp]> = [
    ['old API module', /from\s+['"][./]*(?:\.\.\/)*lib\/api['"]/],
    ['old token hook', /use-auth-token/],
    ['old storage module', /lib\/storage['"]/],
    ['raw token keys', /(?:getItemAsync|setItemAsync|deleteItemAsync)\(\s*['"](?:accessToken|refreshToken|onboardingDone)['"]/],
    ['legacy mobile login endpoint', /\/api\/auth\/mobile/],
  ]

  for (const [label, pattern] of banned) {
    it(`no ${label}`, () => {
      const hits = files.filter((f) => pattern.test(readFileSync(f, 'utf8'))).map((f) => relative(root, f))
      assert.deepEqual(hits, [])
    })
  }

  it('only the session module touches SecureStore for credentials', () => {
    const hits = files
      .filter((f) => readFileSync(f, 'utf8').includes("from 'expo-secure-store'"))
      .map((f) => relative(root, f).split(sep).join('/'))
      .sort()
    assert.deepEqual(hits, ['lib/auth/secure-storage.ts', 'lib/preferences.ts'])
  })
})
