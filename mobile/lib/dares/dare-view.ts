import type { Dare } from '../api-v2/endpoints'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** "2d left", "5h left", "12m left", or "Expired". */
export function expiryLabel(expiresAt: string, now = Date.now()): string {
  const left = Date.parse(expiresAt) - now
  if (!(left > 0)) return 'Expired'
  if (left >= DAY) return `${Math.floor(left / DAY)}d left`
  if (left >= HOUR) return `${Math.floor(left / HOUR)}h left`
  return `${Math.max(1, Math.floor(left / MINUTE))}m left`
}

/** Server derives EXPIRED lazily, so also treat a stale OPEN dare past its time as expired. */
export function isExpired(dare: Pick<Dare, 'state' | 'expiresAt'>, now = Date.now()) {
  return dare.state === 'EXPIRED' || (dare.state === 'OPEN' && Date.parse(dare.expiresAt) <= now)
}

export function isOpen(dare: Pick<Dare, 'state' | 'expiresAt'>, now = Date.now()) {
  return dare.state === 'OPEN' && !isExpired(dare, now)
}

/** A received dare can be accepted/declined while open, and not once an attempt exists. */
export function canRespond(dare: Dare, now = Date.now()) {
  return isOpen(dare, now) && dare.myAttemptId === null
}

/** Declining is private: a declined dare is simply hidden from the active inbox, never labelled to others. */
export function canFilm(dare: Dare, now = Date.now()) {
  return isOpen(dare, now) && dare.myResponse !== 'DECLINED'
}

export function targetName(dare: Dare) {
  if (!dare.invite) return 'Anyone'
  return dare.invite.type === 'USER' ? dare.invite.user.displayName || dare.invite.user.username : dare.invite.group.name
}

export function applyResponse(dare: Dare, response: 'ACCEPTED' | 'DECLINED' | null): Dare {
  return { ...dare, myResponse: response }
}

/** Open challenges: anyone can attempt until it expires; one clip each. */
export function canAttempt(dare: Dare, now = Date.now()) {
  return isOpen(dare, now) && dare.myAttemptId === null
}

export function clipCountLabel(count: number) {
  return count === 1 ? '1 clip' : `${count} clips`
}
