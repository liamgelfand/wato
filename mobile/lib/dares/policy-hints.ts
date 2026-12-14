import type { BannedCategory } from '@wato/contracts'

/**
 * Client-side hints only. The server (`dare-policy.ts`) is the authority and answers 422 DARE_POLICY_VIOLATION;
 * these exist so a person gets a nudge before they hit send. Keep the patterns loose and never block on them.
 */
const HINTS: Array<{ category: BannedCategory; label: string; pattern: RegExp }> = [
  { category: 'ALCOHOL_CHUGGING', label: 'Drinking dares can hurt people', pattern: /\b(chug|shotgun|keg stand|funnel|drink (a|the|your) (whole|entire)|shots? of)\b/i },
  { category: 'DANGEROUS', label: 'This sounds dangerous', pattern: /\b(jump off|off (a|the) (roof|balcony|bridge)|drive (drunk|blindfold)|set .* on fire|choke|hold your breath until)\b/i },
  { category: 'ILLEGAL', label: 'This might be illegal', pattern: /\b(steal|shoplift|trespass|vandali[sz]e|break into|drugs?|weed|cocaine)\b/i },
  { category: 'SEXUAL', label: 'Keep it clean', pattern: /\b(nude|naked|strip|flash|twerk on)\b/i },
  { category: 'HAZING', label: 'Dares should never be forced on someone', pattern: /\b(haz(e|ing)|initiation|pledge)\b/i },
  { category: 'NON_CONSENTING', label: 'Everyone in the clip has to be up for it', pattern: /\b(without (them|him|her) knowing|stranger|prank (a|your) (roommate|professor)|secretly film)\b/i },
]

export type PolicyHint = { category: BannedCategory; label: string }

export function policyHints(...texts: string[]): PolicyHint[] {
  const text = texts.join(' ')
  return HINTS.filter((h) => h.pattern.test(text)).map(({ category, label }) => ({ category, label }))
}

export type CustomDareDraft = { title: string; description: string }

/** Mirrors the contract limits (title 3-100, description 3-500). Returns field errors, empty when valid. */
export function validateCustomDare(draft: CustomDareDraft): Partial<Record<keyof CustomDareDraft, string>> {
  const errors: Partial<Record<keyof CustomDareDraft, string>> = {}
  const title = draft.title.trim()
  const description = draft.description.trim()
  if (title.length < 3) errors.title = 'Give it a title (3+ characters)'
  else if (title.length > 100) errors.title = 'Keep the title under 100 characters'
  if (description.length < 3) errors.description = 'Say what they have to do (3+ characters)'
  else if (description.length > 500) errors.description = 'Keep it under 500 characters'
  return errors
}
