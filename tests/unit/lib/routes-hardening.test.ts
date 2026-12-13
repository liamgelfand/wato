/**
 * @jest-environment node
 */
const prismaMock = {
  attempt: { findUnique: jest.fn() },
  verificationVote: { findUnique: jest.fn(), create: jest.fn() },
  mobileRefreshToken: { findUnique: jest.fn(), deleteMany: jest.fn(), create: jest.fn() },
  user: { findUnique: jest.fn() },
}
const awardPoints = jest.fn()
const rejectPendingAttempt = jest.fn()

jest.mock('@/lib/db', () => ({
  get prisma() {
    return prismaMock
  },
}))
jest.mock('@/lib/notifications', () => ({ createNotification: jest.fn() }))
jest.mock('@/lib/auth-guards', () => ({
  requireApiUser: async () => ({ user: { id: 'mod1', role: 'MODERATOR' } }),
  requireApiPermission: () => null,
}))
jest.mock('@/lib/points', () => ({
  awardPoints: (...args: unknown[]) => awardPoints(...args),
  rejectPendingAttempt: (...args: unknown[]) => rejectPendingAttempt(...args),
  AttemptNotPendingError: class AttemptNotPendingError extends Error {},
}))

import { NextRequest } from 'next/server'
import { AttemptNotPendingError } from '@/lib/points'
import { POST as verifyPOST } from '@/app/api/attempts/[id]/verify/route'
import { POST as refreshPOST } from '@/app/api/auth/mobile/refresh/route'
import { middleware } from '@/middleware'

const ATTEMPT_ID = 'cjld2cjxh0000qzrmn831i7rn'
const ctx = { params: Promise.resolve({ id: ATTEMPT_ID }) }

function jsonReq(body: unknown) {
  return new Request('http://x/api', { method: 'POST', body: JSON.stringify(body) })
}

describe('POST /api/attempts/[id]/verify — no stray vote', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    prismaMock.attempt.findUnique.mockResolvedValue({
      id: ATTEMPT_ID,
      userId: 'owner',
      status: 'PENDING',
      challenge: { points: 20, title: 'T' },
    })
    prismaMock.verificationVote.findUnique.mockResolvedValue(null)
  })

  it('never writes the vote outside the claim transaction', async () => {
    awardPoints.mockResolvedValue(undefined)
    const res = await verifyPOST(jsonReq({ vote: 'VERIFY' }), ctx)
    expect(res.status).toBe(200)
    expect(prismaMock.verificationVote.create).not.toHaveBeenCalled()
    // vote writer is handed to awardPoints as the in-transaction callback
    expect(awardPoints).toHaveBeenCalledWith('owner', ATTEMPT_ID, 20, expect.any(Function))
  })

  it('returns 409 and persists no vote when the attempt was already decided', async () => {
    awardPoints.mockRejectedValue(new AttemptNotPendingError())
    const res = await verifyPOST(jsonReq({ vote: 'VERIFY' }), ctx)
    expect(res.status).toBe(409)
    expect(prismaMock.verificationVote.create).not.toHaveBeenCalled()
  })

  it('reject path: lost race returns 409; vote writer is passed to the transaction', async () => {
    rejectPendingAttempt.mockResolvedValue(false)
    const res = await verifyPOST(jsonReq({ vote: 'REJECT', reason: 'no' }), ctx)
    expect(res.status).toBe(409)
    expect(rejectPendingAttempt).toHaveBeenCalledWith(ATTEMPT_ID, expect.any(Function))
    expect(prismaMock.verificationVote.create).not.toHaveBeenCalled()
  })

  it('duplicate concurrent vote (P2002) is a 400, not a 500', async () => {
    awardPoints.mockRejectedValue(Object.assign(new Error('dup'), { code: 'P2002' }))
    const res = await verifyPOST(jsonReq({ vote: 'VERIFY' }), ctx)
    expect(res.status).toBe(400)
  })

  it('malformed JSON body is a 400, not a 500', async () => {
    const res = await verifyPOST(
      new Request('http://x/api', { method: 'POST', body: '{oops' }),
      ctx
    )
    expect(res.status).toBe(400)
    expect(awardPoints).not.toHaveBeenCalled()
  })
})

describe('POST /api/auth/mobile/refresh — malformed input', () => {
  it('returns 400 for malformed JSON and non-string tokens', async () => {
    const bad = await refreshPOST(new Request('http://x', { method: 'POST', body: '{oops' }))
    expect(bad.status).toBe(400)
    const wrongType = await refreshPOST(jsonReq({ refreshToken: { $ne: 1 } }))
    expect(wrongType.status).toBe(400)
  })

  it('returns 401 for an unknown token', async () => {
    prismaMock.mobileRefreshToken.findUnique.mockResolvedValue(null)
    const res = await refreshPOST(jsonReq({ refreshToken: 'nope' }))
    expect(res.status).toBe(401)
  })
})

describe('middleware rate-limit buckets are per action', () => {
  const ip = { 'x-forwarded-for': '203.0.113.9' }
  const call = (path: string) =>
    middleware(new NextRequest(`http://localhost${path}`, { method: 'POST', headers: ip }))

  it('exhausting login does not throttle register or refresh from the same IP', async () => {
    for (let i = 0; i < 10; i++) {
      expect((await call('/api/auth/mobile/login')).status).toBe(200)
    }
    expect((await call('/api/auth/mobile/login')).status).toBe(429)
    expect((await call('/api/auth/register')).status).toBe(200)
    expect((await call('/api/auth/mobile/refresh')).status).toBe(200)
  })

  it('message send and thread creation use separate buckets', async () => {
    const other = { 'x-forwarded-for': '203.0.113.10' }
    const send = () =>
      middleware(
        new NextRequest('http://localhost/api/messages/abc/send', { method: 'POST', headers: other })
      )
    for (let i = 0; i < 20; i++) await send()
    expect((await send()).status).toBe(429)
    const thread = await middleware(
      new NextRequest('http://localhost/api/messages/create-thread', { method: 'POST', headers: other })
    )
    expect(thread.status).toBe(200)
  })
})
