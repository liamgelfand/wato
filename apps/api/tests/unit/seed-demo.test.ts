import { describe, expect, it } from 'vitest'
import { DARES, assertNotProduction, resolveDemoPassword } from '../../src/scripts/demo-data.js'
import { evaluateDarePolicy } from '../../src/services/dare-policy.js'

describe('demo seed (no database)', () => {
  it('refuses to run in production', () => {
    expect(() => assertNotProduction({ NODE_ENV: 'production' })).toThrow(/production/)
    expect(() => assertNotProduction({ NODE_ENV: 'development' })).not.toThrow()
  })

  it('uses DEMO_PASSWORD when given and otherwise generates a different one each run', () => {
    expect(resolveDemoPassword({ DEMO_PASSWORD: 'x'.repeat(14) })).toEqual({ password: 'x'.repeat(14), generated: false })
    expect(() => resolveDemoPassword({ DEMO_PASSWORD: 'short' })).toThrow(/at least/)
    const a = resolveDemoPassword({})
    expect(a.generated).toBe(true)
    expect(a.password).not.toBe(resolveDemoPassword({}).password)
  })

  it('only contains dares that pass the dare policy', () => {
    for (const d of DARES) {
      expect(evaluateDarePolicy(d.custom), d.key).toEqual({ allowed: true, violations: [] })
    }
  })

  it('has open challenges with no invite, and challenges with several attempts', () => {
    expect(DARES.filter((d) => !d.target && !d.group).length).toBeGreaterThanOrEqual(3)
    expect(DARES.filter((d) => (d.attempts ?? []).length > 1).length).toBeGreaterThan(0)
  })
})
