import { api } from '../auth/runtime'

export type ReportReason = 'UNSAFE' | 'HARASSMENT' | 'SEXUAL' | 'NON_CONSENT' | 'SPAM' | 'OTHER'

export const REPORT_REASONS: Array<{ reason: ReportReason; label: string }> = [
  { reason: 'UNSAFE', label: 'Dangerous or illegal' },
  { reason: 'NON_CONSENT', label: "Features someone who didn't agree" },
  { reason: 'SEXUAL', label: 'Sexual content' },
  { reason: 'HARASSMENT', label: 'Harassment or bullying' },
  { reason: 'SPAM', label: 'Spam' },
  { reason: 'OTHER', label: 'Something else' },
]

/** Seam for the moderation backend. */
export interface SafetyActions {
  reportClip(attemptId: string, reason: ReportReason): Promise<void>
  blockUser(userId: string): Promise<void>
}

/**
 * TODO(safety-api): the API has no report endpoint on main yet (docs/API-V2.md lists reports, takedown and
 * jury as a later step). Until `POST /reports` exists, reporting is accepted locally and NOT sent anywhere:
 * replace `reportClip` with the real call, then drop the `delivered: false` caveat in the UI copy.
 * Blocking is real (`POST /blocks`).
 */
export const safety: SafetyActions & { reportDelivered: boolean } = {
  reportDelivered: false,
  async reportClip() {
    // Intentionally a no-op until the reports endpoint ships.
  },
  blockUser: (userId) => api.blocks.block(userId).then(() => undefined),
}
