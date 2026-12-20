import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Dare } from '../api-v2/endpoints'
import { MAX_CLIP_SECONDS, MIN_CLIP_SECONDS, formatClock, isLongEnough } from './clip-limits'
import { canFilm, canRespond, expiryLabel, isExpired, targetName } from './dare-view'
import { policyHints, validateCustomDare } from './policy-hints'
import { clipShareUrl } from './share'

const user = { id: 'u1', username: 'ada', displayName: 'Ada', avatarUrl: null }
const NOW = Date.parse('2026-06-01T12:00:00.000Z')
const at = (ms: number) => new Date(NOW + ms).toISOString()

function dare(over: Partial<Dare> = {}): Dare {
  return {
    id: 'd1',
    giver: user,
    invite: { type: 'USER', user: { ...user, id: 'u2', username: 'bo', displayName: null } },
    title: 'Eat a lemon',
    description: 'Whole thing',
    category: 'FOOD',
    templateId: null,
    state: 'OPEN',
    expiresAt: at(3 * 3600_000),
    attemptCount: 0,
    myResponse: null,
    targetResponse: null,
    myAttemptId: null,
    createdAt: at(-1000),
    ...over,
  }
}

describe('dare view', () => {
  it('labels expiry', () => {
    assert.equal(expiryLabel(at(2 * 86_400_000 + 5), NOW), '2d left')
    assert.equal(expiryLabel(at(5 * 3600_000), NOW), '5h left')
    assert.equal(expiryLabel(at(12 * 60_000), NOW), '12m left')
    assert.equal(expiryLabel(at(1000), NOW), '1m left')
    assert.equal(expiryLabel(at(-1), NOW), 'Expired')
  })

  it('treats an open dare past its time as expired', () => {
    assert.equal(isExpired(dare({ expiresAt: at(-5) }), NOW), true)
    assert.equal(isExpired(dare({ state: 'EXPIRED' }), NOW), true)
    assert.equal(isExpired(dare(), NOW), false)
  })

  it('only open dares without an attempt can be accepted or declined', () => {
    assert.equal(canRespond(dare(), NOW), true)
    assert.equal(canRespond(dare({ myAttemptId: 'a1' }), NOW), false)
    assert.equal(canRespond(dare({ expiresAt: at(-5) }), NOW), false)
    assert.equal(canRespond(dare({ state: 'CANCELED' }), NOW), false)
  })

  it('a declined dare cannot be filmed', () => {
    assert.equal(canFilm(dare({ myResponse: 'DECLINED' }), NOW), false)
    assert.equal(canFilm(dare({ myResponse: 'ACCEPTED' }), NOW), true)
  })

  it('names the invite', () => {
    assert.equal(targetName(dare()), 'bo')
    assert.equal(targetName(dare({ invite: null })), 'Anyone')
    assert.equal(targetName(dare({ invite: { type: 'GROUP', group: { id: 'g', name: 'Storrs 4B' } } })), 'Storrs 4B')
  })
})

describe('policy hints', () => {
  it('nudges on risky wording and stays quiet otherwise', () => {
    assert.deepEqual(policyHints('Chug a beer in 10 seconds').map((h) => h.category), ['ALCOHOL_CHUGGING'])
    assert.equal(policyHints('Sing a full song in the library').length, 0)
  })

  it('validates custom dares against the contract limits', () => {
    assert.deepEqual(validateCustomDare({ title: 'ab', description: 'ok!' }), { title: 'Give it a title (3+ characters)' })
    assert.deepEqual(validateCustomDare({ title: 'Fine title', description: 'x'.repeat(501) }), { description: 'Keep it under 500 characters' })
    assert.deepEqual(validateCustomDare({ title: '  Fine  ', description: ' do it ' }), {})
  })
})

describe('capture limits and share links', () => {
  it('keeps the cap within the 30-60 s product range', () => {
    assert.ok(MAX_CLIP_SECONDS >= 30 && MAX_CLIP_SECONDS <= 60)
    assert.equal(isLongEnough(MIN_CLIP_SECONDS - 0.5), false)
    assert.equal(isLongEnough(MIN_CLIP_SECONDS), true)
    assert.equal(formatClock(75, 90), '1:15')
    assert.equal(formatClock(999, 30), '0:30')
  })

  it('builds /d/[id] share links', () => {
    assert.match(clipShareUrl('att 1'), /\/d\/att%201$/)
  })
})
