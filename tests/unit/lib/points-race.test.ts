/**
 * @jest-environment node
 */
const tx = {
  attempt: { updateMany: jest.fn() },
  pointsLedger: { findUnique: jest.fn(), create: jest.fn() },
  user: { update: jest.fn() },
}
const prismaMock = {
  $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<void>) => fn(tx)),
  attempt: { updateMany: jest.fn(), findUnique: jest.fn() },
}

jest.mock('@/lib/db', () => ({
  get prisma() {
    return prismaMock
  },
}))
jest.mock('@/lib/notifications', () => ({ createNotification: jest.fn() }))
jest.mock('@/lib/badges', () => ({ checkAndAwardBadges: jest.fn() }))
jest.mock('@/lib/streaks', () => ({ recordStreakActivity: jest.fn() }))
jest.mock('@/lib/friends', () => ({ getFriendIds: jest.fn(async () => []) }))

import { awardPoints, rejectPendingAttempt, AttemptNotPendingError } from '@/lib/points'

describe('awardPoints concurrency guard', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    tx.pointsLedger.findUnique.mockResolvedValue(null)
    prismaMock.attempt.findUnique.mockResolvedValue(null)
  })

  it('claims the attempt only while it is PENDING and owned by the awardee', async () => {
    tx.attempt.updateMany.mockResolvedValue({ count: 1 })
    await awardPoints('u1', 'a1', 30)
    expect(tx.attempt.updateMany).toHaveBeenCalledWith({
      where: { id: 'a1', userId: 'u1', status: 'PENDING' },
      data: { status: 'APPROVED' },
    })
    expect(tx.pointsLedger.create).toHaveBeenCalledTimes(1)
    expect(tx.user.update).toHaveBeenCalledTimes(1)
  })

  it('credits nothing when the attempt is not pending (draft, rejected, already approved)', async () => {
    tx.attempt.updateMany.mockResolvedValue({ count: 0 })
    await expect(awardPoints('u1', 'a1', 30)).rejects.toBeInstanceOf(AttemptNotPendingError)
    expect(tx.pointsLedger.create).not.toHaveBeenCalled()
    expect(tx.user.update).not.toHaveBeenCalled()
  })

  it('rejectPendingAttempt reports whether it won the race', async () => {
    tx.attempt.updateMany.mockResolvedValueOnce({ count: 1 })
    await expect(rejectPendingAttempt('a1')).resolves.toBe(true)
    tx.attempt.updateMany.mockResolvedValueOnce({ count: 0 })
    await expect(rejectPendingAttempt('a1')).resolves.toBe(false)
    expect(tx.attempt.updateMany).toHaveBeenCalledWith({
      where: { id: 'a1', status: 'PENDING' },
      data: { status: 'REJECTED' },
    })
  })

  describe('vote is written only in the transaction that wins the claim', () => {
    it('awardPoints: callback runs after a successful claim', async () => {
      tx.attempt.updateMany.mockResolvedValue({ count: 1 })
      const recordVote = jest.fn()
      await awardPoints('u1', 'a1', 30, recordVote)
      expect(recordVote).toHaveBeenCalledWith(tx)
    })

    it('awardPoints: no vote when the claim fails', async () => {
      tx.attempt.updateMany.mockResolvedValue({ count: 0 })
      const recordVote = jest.fn()
      await expect(awardPoints('u1', 'a1', 30, recordVote)).rejects.toBeInstanceOf(
        AttemptNotPendingError
      )
      expect(recordVote).not.toHaveBeenCalled()
    })

    it('awardPoints: a failing vote insert aborts the whole transaction (no ledger credit)', async () => {
      tx.attempt.updateMany.mockResolvedValue({ count: 1 })
      const recordVote = jest.fn().mockRejectedValue(new Error('P2002'))
      await expect(awardPoints('u1', 'a1', 30, recordVote)).rejects.toThrow('P2002')
      expect(tx.pointsLedger.create).not.toHaveBeenCalled()
    })

    it('rejectPendingAttempt: callback only runs when the reject claim wins', async () => {
      const recordVote = jest.fn()
      tx.attempt.updateMany.mockResolvedValueOnce({ count: 0 })
      await expect(rejectPendingAttempt('a1', recordVote)).resolves.toBe(false)
      expect(recordVote).not.toHaveBeenCalled()

      tx.attempt.updateMany.mockResolvedValueOnce({ count: 1 })
      await expect(rejectPendingAttempt('a1', recordVote)).resolves.toBe(true)
      expect(recordVote).toHaveBeenCalledWith(tx)
    })
  })
})
