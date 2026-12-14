/** Voter reputation: agreement with the final jury outcome decides how much a juror's vote counts. */

/** Jurors with fewer decided cases than this vote at full weight. */
export const MIN_HISTORY = 5
export const MIN_WEIGHT = 0.25
/** Smoothed agreement at or above this rate earns full weight. */
export const FULL_WEIGHT_RATE = 0.8
/** Jurors with at least this many cases and a smoothed rate below REVOKE_RATE lose voting rights. */
export const REVOKE_AFTER = 10
export const REVOKE_RATE = 0.3

export interface Reputation {
  voted: number
  agreed: number
}

/** Laplace-smoothed agreement rate, so one early disagreement is not a verdict on a new juror. */
export const agreementRate = (r: Reputation) => (r.agreed + 1) / (r.voted + 2)

export function jurorWeight(r: Reputation | null): number {
  if (!r || r.voted < MIN_HISTORY) return 1
  return Math.min(1, Math.max(MIN_WEIGHT, agreementRate(r) / FULL_WEIGHT_RATE))
}

export const shouldRevoke = (r: Reputation) => r.voted >= REVOKE_AFTER && agreementRate(r) < REVOKE_RATE

/** Weighted majority. A tie verifies: verification is a signal, and doubt never removes a clip. */
export function tally(votes: { vote: 'VERIFY' | 'REJECT'; weight: number }[]): 'VERIFIED' | 'REJECTED' {
  let verify = 0
  let reject = 0
  for (const v of votes) {
    if (v.vote === 'VERIFY') verify += v.weight
    else reject += v.weight
  }
  return reject > verify ? 'REJECTED' : 'VERIFIED'
}
