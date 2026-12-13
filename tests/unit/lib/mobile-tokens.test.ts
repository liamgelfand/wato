/**
 * @jest-environment node
 */
const prismaMock = {
  mobileRefreshToken: {
    findUnique: jest.fn(),
    deleteMany: jest.fn(),
    create: jest.fn(),
  },
}
jest.mock('@/lib/db', () => ({
  get prisma() {
    return prismaMock
  },
}))

import { rotateRefreshToken, createAccessToken, verifyAccessToken } from '@/lib/mobile-tokens'

const live = { id: 't1', userId: 'u1', expiresAt: new Date(Date.now() + 60_000) }

describe('rotateRefreshToken', () => {
  beforeEach(() => jest.clearAllMocks())

  it('issues a new token when it consumes the old one', async () => {
    prismaMock.mobileRefreshToken.findUnique.mockResolvedValue(live)
    prismaMock.mobileRefreshToken.deleteMany.mockResolvedValue({ count: 1 })
    const result = await rotateRefreshToken('raw')
    expect(result?.userId).toBe('u1')
    expect(result?.newRefreshToken).toHaveLength(64)
  })

  it('refuses a token that a concurrent request already consumed (no double exchange)', async () => {
    prismaMock.mobileRefreshToken.findUnique.mockResolvedValue(live)
    prismaMock.mobileRefreshToken.deleteMany.mockResolvedValue({ count: 0 })
    await expect(rotateRefreshToken('raw')).resolves.toBeNull()
    expect(prismaMock.mobileRefreshToken.create).not.toHaveBeenCalled()
  })

  it('refuses unknown and expired tokens', async () => {
    prismaMock.mobileRefreshToken.findUnique.mockResolvedValueOnce(null)
    await expect(rotateRefreshToken('nope')).resolves.toBeNull()

    prismaMock.mobileRefreshToken.findUnique.mockResolvedValueOnce({
      ...live,
      expiresAt: new Date(Date.now() - 1000),
    })
    prismaMock.mobileRefreshToken.deleteMany.mockResolvedValueOnce({ count: 1 })
    await expect(rotateRefreshToken('old')).resolves.toBeNull()
    expect(prismaMock.mobileRefreshToken.create).not.toHaveBeenCalled()
  })
})

describe('verifyAccessToken with malformed input', () => {
  it.each(['', 'abc', 'a.b', 'a.b.c', '....', '%%%.%%%.%%%', 'x'.repeat(5000)])(
    'returns null (no throw) for %p',
    async (token) => {
      await expect(verifyAccessToken(token)).resolves.toBeNull()
    }
  )

  it('returns null for a correctly signed token whose body is not JSON', async () => {
    const { createHmac } = await import('crypto')
    const header = Buffer.from('{"alg":"HS256"}').toString('base64url')
    const body = Buffer.from('not json').toString('base64url')
    const sig = createHmac('sha256', process.env.NEXTAUTH_SECRET as string)
      .update(`${header}.${body}`)
      .digest('base64url')
    await expect(verifyAccessToken(`${header}.${body}.${sig}`)).resolves.toBeNull()
  })

  it('still accepts a valid token', async () => {
    const token = await createAccessToken({
      id: 'u1', email: 'a@b.c', username: 'u', name: null, role: 'USER', avatarUrl: null,
    })
    await expect(verifyAccessToken(token)).resolves.toMatchObject({ sub: 'u1' })
  })
})
