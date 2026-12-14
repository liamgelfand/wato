import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { testUser } from '../test-helpers'
import { ageOn, checkDateOfBirth, maskDob, parseIsoDate } from './age'
import { redirectFor } from './gate'

const now = new Date('2026-06-15T12:00:00Z')

describe('18+ gate', () => {
  it('accepts exactly 18 on the birthday and rejects the day before', () => {
    assert.deepEqual(checkDateOfBirth('2008-06-15', now), { ok: true, dob: '2008-06-15' })
    assert.deepEqual(checkDateOfBirth('2008-06-16', now), { ok: false, reason: 'underage' })
  })

  it('handles leap-day birthdays', () => {
    assert.equal(ageOn('2004-02-29', new Date('2026-02-28T00:00:00Z')), 21)
    assert.equal(ageOn('2004-02-29', new Date('2026-03-01T00:00:00Z')), 22)
  })

  it('rejects malformed, impossible and future dates', () => {
    assert.equal(parseIsoDate('2004-02-30'), null)
    assert.equal(parseIsoDate('04-02-2004'), null)
    assert.deepEqual(checkDateOfBirth('2004-13-01', now), { ok: false, reason: 'format' })
    assert.deepEqual(checkDateOfBirth('2030-01-01', now), { ok: false, reason: 'future' })
  })

  it('masks typed digits into YYYY-MM-DD', () => {
    assert.equal(maskDob('2004'), '2004')
    assert.equal(maskDob('200403'), '2004-03')
    assert.equal(maskDob('20040327'), '2004-03-27')
    assert.equal(maskDob('2004-03-27999'), '2004-03-27')
  })
})

describe('route gate', () => {
  const signedIn = { status: 'signedIn', user: testUser } as const
  const signedOut = { status: 'signedOut', user: null } as const

  it('does nothing while loading', () => {
    assert.equal(redirectFor({ status: 'loading', user: null }, '(tabs)'), null)
  })

  it('sends signed-out users to onboarding except on auth routes', () => {
    assert.equal(redirectFor(signedOut, '(tabs)'), '/onboarding')
    assert.equal(redirectFor(signedOut, 'groups'), '/onboarding')
    assert.equal(redirectFor(signedOut, 'login'), null)
    assert.equal(redirectFor(signedOut, 'verify-email'), null)
  })

  it('keeps signed-in users out of auth routes', () => {
    assert.equal(redirectFor(signedIn, 'login'), '/')
    assert.equal(redirectFor(signedIn, '(tabs)'), null)
  })

  it('forces age confirmation for accounts that lack it', () => {
    const legacy = { status: 'signedIn', user: { ...testUser, ageConfirmed: false } } as const
    assert.equal(redirectFor(legacy, '(tabs)'), '/age-confirm')
    assert.equal(redirectFor(legacy, 'age-confirm'), null)
    assert.equal(redirectFor(signedIn, 'age-confirm'), '/')
  })
})
