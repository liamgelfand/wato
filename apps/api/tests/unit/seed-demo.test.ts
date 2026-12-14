import { describe, expect, it } from 'vitest'
import { DARES, assertNotProduction, resolveDemoPassword } from '../../src/scripts/demo-data.js'
import { evaluateDarePolicy } from '../../src/services/dare-policy.js'
import { findTemplate } from '../../src/services/dare-templates.js'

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
      const content = d.custom ?? (d.tpl ? findTemplate(d.tpl) : undefined)
      expect(content, d.key).toBeDefined()
      expect(evaluateDarePolicy(content as { title: string; description: string }), d.key).toEqual({ allowed: true, violations: [] })
    }
  })
})
