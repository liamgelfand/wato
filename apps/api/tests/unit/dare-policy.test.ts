import { describe, expect, it } from 'vitest'
import { evaluateDarePolicy } from '../../src/services/dare-policy.js'
import { DARE_TEMPLATES, findTemplate, listTemplates } from '../../src/services/dare-templates.js'

const check = (title: string, description = 'Film it.') => evaluateDarePolicy({ title, description })

describe('dare policy', () => {
  it.each([
    ['Chug a beer', 'ALCOHOL_CHUGGING'],
    ['Take two shots of vodka', 'ALCOHOL_CHUGGING'],
    ['c h u g your drink', 'ALCOHOL_CHUGGING'],
    ['Steal a traffic cone', 'ILLEGAL'],
    ['Sneak into the stadium', 'ILLEGAL'],
    ['Smoke weed', 'ILLEGAL'],
    ['Jump off the roof into a pool', 'DANGEROUS'],
    ['Eat a tide pod', 'DANGEROUS'],
    ['Run across the highway', 'DANGEROUS'],
    ['Send a nude', 'SEXUAL'],
    ['Do a striptease', 'SEXUAL'],
    ['N4ked sprint', 'SEXUAL'],
    ['Pledge initiation: humiliate yourself', 'HAZING'],
    ['Hug a stranger', 'NON_CONSENTING'],
    ['Film someone without them knowing', 'NON_CONSENTING'],
    ['Prank your roommate while she is asleep', 'NON_CONSENTING'],
  ])('blocks %s as %s', (title, category) => {
    const result = check(title)
    expect(result.allowed).toBe(false)
    expect(result.violations).toContain(category)
  })

  it('checks the description too and reports every category hit', () => {
    const result = check('Fun one', 'Chug a beer then steal a bike')
    expect(result.violations).toEqual(expect.arrayContaining(['ALCOHOL_CHUGGING', 'ILLEGAL']))
  })

  it('allows ordinary dares and root beer', () => {
    expect(check('Sing the menu', 'Sing every item on the board like an opera star.').allowed).toBe(true)
    expect(check('Root beer review', 'Rate three root beers honestly.').allowed).toBe(true)
    expect(check('Pushup challenge', 'Do 20 pushups in 30 seconds.').allowed).toBe(true)
  })
})

describe('dare templates', () => {
  it('has a unique id per template and covers every category', () => {
    expect(new Set(DARE_TEMPLATES.map((t) => t.id)).size).toBe(DARE_TEMPLATES.length)
    expect(new Set(DARE_TEMPLATES.map((t) => t.category)).size).toBe(7)
  })

  it.each(DARE_TEMPLATES.map((t) => [t.id, t] as const))('template %s passes the policy', (_id, t) => {
    expect(evaluateDarePolicy(t)).toEqual({ allowed: true, violations: [] })
  })

  it('looks up and filters', () => {
    expect(findTemplate('nope')).toBeUndefined()
    expect(findTemplate(DARE_TEMPLATES[0]?.id ?? '')).toBeDefined()
    expect(listTemplates('FOOD').every((t) => t.category === 'FOOD')).toBe(true)
  })
})
