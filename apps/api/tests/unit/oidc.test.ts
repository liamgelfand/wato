import { beforeAll, describe, expect, it } from 'vitest'
import { SignJWT } from 'jose'
import { sha256Hex } from '../../src/lib/crypto.js'
import { JwksOidcVerifier, OidcError } from '../../src/services/oidc.js'
import { providerKeys, testEnv, type ProviderKeys } from '../helpers.js'

const NONCE = 'client-generated-nonce-0123456789'

describe('JwksOidcVerifier (mocked JWKS, no network)', () => {
  let apple: ProviderKeys
  let google: ProviderKeys
  let verifier: JwksOidcVerifier

  beforeAll(async () => {
    apple = await providerKeys('https://appleid.apple.com', 'com.wato.ios')
    google = await providerKeys('https://accounts.google.com', 'google-ios-client')
    verifier = new JwksOidcVerifier(testEnv(), { APPLE: apple.jwks, GOOGLE: google.jwks })
  })

  const claims = { sub: 'apple-sub-1', email: 'Kid@Example.com', email_verified: 'true', nonce: NONCE }

  it('accepts a valid Apple token and normalises claims', async () => {
    const id = await verifier.verify('APPLE', await apple.sign(claims), NONCE)
    expect(id).toEqual({
      provider: 'APPLE',
      subject: 'apple-sub-1',
      email: 'kid@example.com',
      emailVerified: true,
      isPrivateRelay: false,
    })
  })

  it('accepts the SHA-256 hex of the nonce (hashed-nonce flows)', async () => {
    const token = await apple.sign({ ...claims, nonce: sha256Hex(NONCE) })
    await expect(verifier.verify('APPLE', token, NONCE)).resolves.toMatchObject({ subject: 'apple-sub-1' })
  })

  it('flags Apple private relay addresses', async () => {
    const token = await apple.sign({ ...claims, email: 'abc123@privaterelay.appleid.com', is_private_email: 'true' })
    await expect(verifier.verify('APPLE', token, NONCE)).resolves.toMatchObject({ isPrivateRelay: true, emailVerified: true })
  })

  it('accepts any configured audience (iOS and web client ids)', async () => {
    await expect(verifier.verify('APPLE', await apple.sign(claims, { audience: 'com.wato.web' }), NONCE)).resolves.toBeDefined()
    const g = { sub: 'g-1', email: 'a@gmail.com', email_verified: true, nonce: NONCE }
    await expect(verifier.verify('GOOGLE', await google.sign(g, { audience: 'google-web-client' }), NONCE)).resolves.toBeDefined()
  })

  it('accepts both Google issuer spellings and reports unverified email', async () => {
    const g = { sub: 'g-2', email: 'a@gmail.com', email_verified: false, nonce: NONCE }
    const id = await verifier.verify('GOOGLE', await google.sign(g, { issuer: 'accounts.google.com' }), NONCE)
    expect(id.emailVerified).toBe(false)
  })

  it.each([
    ['wrong audience', (k: ProviderKeys) => k.sign(claims, { audience: 'com.attacker.app' })],
    ['wrong issuer', (k: ProviderKeys) => k.sign(claims, { issuer: 'https://evil.example.com' })],
    ['expired token', (k: ProviderKeys) => k.sign(claims, { expiresIn: Math.floor(Date.now() / 1000) - 3600 })],
    ['unknown signing key', (k: ProviderKeys) => k.signWithUnknownKey(claims)],
    ['unknown kid', (k: ProviderKeys) => k.sign(claims, { kid: 'other' })],
    ['nonce mismatch', (k: ProviderKeys) => k.sign({ ...claims, nonce: 'someone-elses-nonce-000000' })],
    ['missing nonce', (k: ProviderKeys) => k.sign({ sub: 'x', email: 'a@b.co', email_verified: true })],
    ['missing subject', (k: ProviderKeys) => k.sign({ email: 'a@b.co', nonce: NONCE })],
  ])('rejects %s', async (_name, make) => {
    await expect(verifier.verify('APPLE', await make(apple), NONCE)).rejects.toBeInstanceOf(OidcError)
  })

  it('rejects an Apple token presented as a Google token (issuer/key mismatch)', async () => {
    await expect(verifier.verify('GOOGLE', await apple.sign(claims), NONCE)).rejects.toBeInstanceOf(OidcError)
  })

  it('rejects unsigned and HS256 tokens (algorithm confusion)', async () => {
    const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify({ ...claims, iss: 'https://appleid.apple.com', aud: 'com.wato.ios', exp: 9999999999, iat: 1 })).toString('base64url')}.`
    await expect(verifier.verify('APPLE', none, NONCE)).rejects.toBeInstanceOf(OidcError)
    const hs = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256', kid: 'test-key' })
      .setIssuer('https://appleid.apple.com')
      .setAudience('com.wato.ios')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(new TextEncoder().encode('x'.repeat(32)))
    await expect(verifier.verify('APPLE', hs, NONCE)).rejects.toBeInstanceOf(OidcError)
  })

  it('rejects everything when a provider has no configured client ids', async () => {
    const unconfigured = new JwksOidcVerifier(testEnv({ APPLE_CLIENT_IDS: '' }), { APPLE: apple.jwks, GOOGLE: google.jwks })
    await expect(unconfigured.verify('APPLE', await apple.sign(claims), NONCE)).rejects.toBeInstanceOf(OidcError)
  })
})
