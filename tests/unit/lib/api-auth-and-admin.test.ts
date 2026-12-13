/**
 * @jest-environment node
 */
const prismaMock = {
  user: { findUnique: jest.fn() },
  attempt: { findUnique: jest.fn() },
}
const authMock = jest.fn()
const verifyAccessToken = jest.fn()
const awardPoints = jest.fn()
const rejectPendingAttempt = jest.fn()

jest.mock('@/lib/db', () => ({
  get prisma() {
    return prismaMock
  },
}))
jest.mock('@/lib/auth', () => ({ auth: (...args: unknown[]) => authMock(...args) }))
jest.mock('@/lib/mobile-tokens', () => ({
  verifyAccessToken: (...args: unknown[]) => verifyAccessToken(...args),
}))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))
jest.mock('next/navigation', () => ({ redirect: jest.fn() }))
jest.mock('@/lib/points', () => ({
  awardPoints: (...args: unknown[]) => awardPoints(...args),
  rejectPendingAttempt: (...args: unknown[]) => rejectPendingAttempt(...args),
  AttemptNotPendingError: class AttemptNotPendingError extends Error {},
}))

import { getApiUser } from '@/lib/api-auth'
import { approveAttemptAction, rejectAttemptAction } from '@/app/admin/actions'

const CUID = 'cjld2cjxh0000qzrmn831i7rn'

describe('getApiUser', () => {
  beforeEach(() => jest.clearAllMocks())

  it('uses the CURRENT role from the database, not the one baked into the token', async () => {
    verifyAccessToken.mockResolvedValue({ sub: 'u1', role: 'ADMIN' })
    prismaMock.user.findUnique.mockResolvedValue({ id: 'u1', role: 'USER' })
    const req = new Request('http://x', { headers: { authorization: 'Bearer t' } })
    await expect(getApiUser(req)).resolves.toMatchObject({ id: 'u1', role: 'USER' })
  })

  it('rejects tokens for deleted users', async () => {
    verifyAccessToken.mockResolvedValue({ sub: 'gone' })
    prismaMock.user.findUnique.mockResolvedValue(null)
    const req = new Request('http://x', { headers: { authorization: 'Bearer t' } })
    await expect(getApiUser(req)).resolves.toBeNull()
  })

  it('does not fall back to the cookie session when the bearer token is invalid', async () => {
    verifyAccessToken.mockResolvedValue(null)
    authMock.mockResolvedValue({ user: { id: 'u1' } })
    const req = new Request('http://x', { headers: { authorization: 'Bearer bad' } })
    await expect(getApiUser(req)).resolves.toBeNull()
    expect(authMock).not.toHaveBeenCalled()
  })
})

describe('admin attempt actions', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    authMock.mockResolvedValue({ user: { id: 'mod1' } })
    // currentSession() re-reads the role from the DB
    prismaMock.user.findUnique.mockResolvedValue({ role: 'MODERATOR', username: 'm', avatarUrl: null })
  })

  it('blocks self-approval (no points awarded)', async () => {
    prismaMock.attempt.findUnique.mockResolvedValue({
      userId: 'mod1',
      challenge: { points: 50 },
    })
    await expect(approveAttemptAction(CUID)).rejects.toThrow(/own attempt/)
    expect(awardPoints).not.toHaveBeenCalled()
  })

  it('approves another user attempt through the guarded awardPoints', async () => {
    prismaMock.attempt.findUnique.mockResolvedValue({
      userId: 'someone',
      challenge: { points: 50 },
    })
    await approveAttemptAction(CUID)
    expect(awardPoints).toHaveBeenCalledWith('someone', CUID, 50)
  })

  it('blocks self-rejection and rejects malformed ids', async () => {
    prismaMock.attempt.findUnique.mockResolvedValue({ userId: 'mod1' })
    await expect(rejectAttemptAction(CUID)).rejects.toThrow(/own attempt/)
    await expect(approveAttemptAction('not-a-cuid')).rejects.toThrow()
  })

  it('denies users without the permission', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ role: 'USER', username: 'u', avatarUrl: null })
    await expect(approveAttemptAction(CUID)).rejects.toThrow('Forbidden')
  })
})
