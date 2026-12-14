import { describe, expect, it } from 'vitest'
import { juryVoteRequestSchema } from '@wato/contracts'
import { escalationFor } from '../../src/services/moderation.js'
import { agreementRate, jurorWeight, MIN_WEIGHT, shouldRevoke, tally } from '../../src/services/reputation.js'
import { FakeTextScreen, FakeVideoModeration } from '../../src/services/screening/fake.js'

describe('strike escalation', () => {
  it('warns, then suspends, then bans', () => {
    expect([1, 2, 3, 4].map(escalationFor)).toEqual(['WARN', 'SUSPEND', 'BAN', 'BAN'])
  })
})

describe('voter reputation', () => {
  it('gives new jurors full weight and smooths early disagreement', () => {
    expect(jurorWeight(null)).toBe(1)
    expect(jurorWeight({ voted: 4, agreed: 0 })).toBe(1)
    expect(agreementRate({ voted: 0, agreed: 0 })).toBe(0.5)
  })

  it('down-weights jurors who diverge from consensus, never below the floor', () => {
    expect(jurorWeight({ voted: 20, agreed: 20 })).toBe(1)
    const mid = jurorWeight({ voted: 20, agreed: 10 })
    expect(mid).toBeLessThan(1)
    expect(mid).toBeGreaterThan(MIN_WEIGHT)
    expect(jurorWeight({ voted: 20, agreed: 0 })).toBe(MIN_WEIGHT)
  })

  it('revokes voting rights only after enough history and a low agreement rate', () => {
    expect(shouldRevoke({ voted: 9, agreed: 0 })).toBe(false)
    expect(shouldRevoke({ voted: 10, agreed: 0 })).toBe(true)
    expect(shouldRevoke({ voted: 10, agreed: 8 })).toBe(false)
  })

  it('decides by weighted majority and verifies on a tie', () => {
    expect(tally([{ vote: 'REJECT', weight: 1 }, { vote: 'VERIFY', weight: 1 }])).toBe('VERIFIED')
    expect(tally([{ vote: 'REJECT', weight: 1 }, { vote: 'VERIFY', weight: 1 }, { vote: 'VERIFY', weight: 1 }])).toBe('VERIFIED')
    expect(tally([{ vote: 'REJECT', weight: 1 }, { vote: 'REJECT', weight: 1 }, { vote: 'VERIFY', weight: 1 }])).toBe('REJECTED')
    // Two low-reputation rejections do not outvote one trusted verification plus one more.
    expect(
      tally([
        { vote: 'REJECT', weight: MIN_WEIGHT },
        { vote: 'REJECT', weight: MIN_WEIGHT },
        { vote: 'VERIFY', weight: 1 },
      ]),
    ).toBe('VERIFIED')
  })
})

describe('jury vote contract', () => {
  it('requires a reason code to reject and forbids one on a verification', () => {
    expect(juryVoteRequestSchema.safeParse({ vote: 'REJECT' }).success).toBe(false)
    expect(juryVoteRequestSchema.safeParse({ vote: 'REJECT', reasonCode: 'FAKED_OR_EDITED' }).success).toBe(true)
    expect(juryVoteRequestSchema.safeParse({ vote: 'VERIFY', reasonCode: 'OTHER' }).success).toBe(false)
    expect(juryVoteRequestSchema.safeParse({ vote: 'VERIFY' }).success).toBe(true)
  })
})

describe('screening fakes', () => {
  const text = new FakeTextScreen()
  it('blocks, reviews or passes text, resisting simple obfuscation', async () => {
    expect((await text.screenText({ kind: 'dare', text: 'Sing the dining hall menu' })).verdict).toBe('PASS')
    expect((await text.screenText({ kind: 'dare', text: 'just KYS' })).verdict).toBe('BLOCK')
    expect((await text.screenText({ kind: 'dare', text: 'k y s' })).verdict).toBe('BLOCK')
    expect((await text.screenText({ kind: 'comment', text: 'say i will find you' })).verdict).toBe('REVIEW')
  })

  it('scripts video verdicts per stream and records calls', async () => {
    const video = new FakeVideoModeration()
    video.verdicts.set('bad', { verdict: 'BLOCK', labels: ['nudity'] })
    expect((await video.screenVideo({ attemptId: 'a', streamUid: 'ok' })).verdict).toBe('PASS')
    expect((await video.screenVideo({ attemptId: 'a', streamUid: 'bad' })).verdict).toBe('BLOCK')
    expect(video.calls).toEqual(['ok', 'bad'])
  })
})
