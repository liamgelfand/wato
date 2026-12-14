export const MIN_AGE = 18

/** Parses a strict YYYY-MM-DD calendar date (rejects 2004-02-30). Returns the same string, or null. */
export function parseIsoDate(input: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.trim())
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const date = new Date(Date.UTC(y, mo - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null
  return m[0]
}

/** Whole years between an ISO date of birth and `now`, by calendar (birthday not reached = one less). */
export function ageOn(dob: string, now: Date): number {
  const [y, m, d] = dob.split('-').map(Number)
  let age = now.getUTCFullYear() - y
  const before = now.getUTCMonth() + 1 < m || (now.getUTCMonth() + 1 === m && now.getUTCDate() < d)
  if (before) age -= 1
  return age
}

export type DobCheck = { ok: true; dob: string } | { ok: false; reason: 'format' | 'future' | 'underage' }

/** The client-side 18+ gate. The server enforces it again; this only avoids a pointless request. */
export function checkDateOfBirth(input: string, now: Date = new Date()): DobCheck {
  const dob = parseIsoDate(input)
  if (!dob) return { ok: false, reason: 'format' }
  const age = ageOn(dob, now)
  if (age < 0) return { ok: false, reason: 'future' }
  if (age < MIN_AGE) return { ok: false, reason: 'underage' }
  return { ok: true, dob }
}

export function dobMessage(reason: Exclude<DobCheck, { ok: true }>['reason']): string {
  switch (reason) {
    case 'format':
      return 'Use the format YYYY-MM-DD'
    case 'future':
      return 'That date is in the future'
    case 'underage':
      return 'Wato is for people 18 and over'
  }
}

/**
 * Turns typed digits into YYYY-MM-DD as the user types ("20040327" -> "2004-03-27"),
 * so the field needs no date-picker dependency and works with the numeric keypad.
 */
export function maskDob(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8)
  if (digits.length <= 4) return digits
  if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`
}
