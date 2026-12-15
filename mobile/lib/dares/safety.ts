import type { SafetyReason } from '@wato/contracts'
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

/** The clip report list says UNSAFE where the API says DANGEROUS. */
export const toApiReason = (reason: ReportReason): SafetyReason => (reason === 'UNSAFE' ? 'DANGEROUS' : reason)

/** Seam for the moderation backend. */
export interface SafetyActions {
  reportClip(attemptId: string, reason: ReportReason): Promise<void>
  reportUser(userId: string, reason: ReportReason): Promise<void>
  blockUser(userId: string): Promise<void>
}

/** Reports go to `POST /reports` (moderation queue); blocking is `POST /blocks`. */
export const safety: SafetyActions = {
  reportClip: (attemptId, reason) => api.reports.create('CLIP', attemptId, toApiReason(reason)).then(() => undefined),
  reportUser: (userId, reason) => api.reports.create('USER', userId, toApiReason(reason)).then(() => undefined),
  blockUser: (userId) => api.blocks.block(userId).then(() => undefined),
}
