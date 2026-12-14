import type { Db } from '../lib/db.js'

export const PURGE_AFTER_DAYS = 30

/**
 * STUB. Hard-deletes accounts soft-deleted more than `olderThanDays` ago (FK cascades remove tokens,
 * identities, memberships, friendships and blocks).
 *
 * TODO before scheduling this in production:
 *  - delete the user's stored files (avatar, proofs) first (SECURITY-REVIEW H6);
 *  - decide what happens to the user's Challenges, which cascade to other users' attempts and the
 *    points ledger (SECURITY-REVIEW M-N5): reassign or anonymise them instead;
 *  - run it from a scheduler (cron / queue), not from the request path.
 */
export async function purgeDeletedUsers(
  db: Db,
  opts: { olderThanDays?: number; now?: Date } = {},
): Promise<number> {
  const now = opts.now ?? new Date()
  const cutoff = new Date(now.getTime() - (opts.olderThanDays ?? PURGE_AFTER_DAYS) * 24 * 60 * 60 * 1000)
  const res = await db.user.deleteMany({ where: { deletedAt: { not: null, lt: cutoff } } })
  return res.count
}
