import { normalizeForPolicy } from '../dare-policy.js'
import type { ScreenResult, Screening, TextKind, TextScreen, VideoModeration } from './types.js'

/** Refused outright. Matched on normalized text (accents, leetspeak and letter spacing folded). */
const BLOCK_TERMS = ['kill yourself', 'kys', 'send nudes', 'child porn', 'rape', 'how to make a bomb']
/** Posted but held for a human. */
const REVIEW_TERMS = ['address is', 'phone number is', 'i will find you', 'snitch', 'slut', 'whore']

const PASS: ScreenResult = { verdict: 'PASS', labels: [] }

const contains = (variants: string[], term: string) =>
  variants.some((v) => new RegExp(`(?:^|\\s)${term.replace(/\s+/g, '\\s+')}(?:\\s|$)`).test(v))

/** Text blocklist screen. A stand-in for a hosted classifier; same interface. */
export class FakeTextScreen implements TextScreen {
  async screenText(input: { kind: TextKind; text: string }): Promise<ScreenResult> {
    const variants = normalizeForPolicy(input.text)
    if (BLOCK_TERMS.some((t) => contains(variants, t))) return { verdict: 'BLOCK', labels: ['blocklist'] }
    if (REVIEW_TERMS.some((t) => contains(variants, t))) return { verdict: 'REVIEW', labels: ['blocklist_review'] }
    return PASS
  }
}

/** Scripted video moderation: unknown streams pass; tests set verdicts per stream uid. */
export class FakeVideoModeration implements VideoModeration {
  readonly verdicts = new Map<string, ScreenResult | Error>()
  readonly calls: string[] = []

  async screenVideo(input: { attemptId: string; streamUid: string }): Promise<ScreenResult> {
    this.calls.push(input.streamUid)
    const scripted = this.verdicts.get(input.streamUid)
    if (scripted instanceof Error) throw scripted
    return scripted ?? PASS
  }
}

export function createFakeScreening(): Screening {
  return { text: new FakeTextScreen(), video: new FakeVideoModeration() }
}
