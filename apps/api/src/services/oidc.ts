import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose'
import type { Env } from '../config/env.js'
import { safeEqual, sha256Hex } from '../lib/crypto.js'

export type SocialProvider = 'APPLE' | 'GOOGLE'

export interface VerifiedIdentity {
  provider: SocialProvider
  subject: string
  email: string | null
  /** True only when the provider vouches that the user controls `email`. */
  emailVerified: boolean
  isPrivateRelay: boolean
}

export class OidcError extends Error {}

export interface OidcVerifier {
  verify(provider: SocialProvider, idToken: string, nonce: string): Promise<VerifiedIdentity>
}

interface ProviderConfig {
  issuers: string[]
  jwksUrl: string
}

const PROVIDERS: Record<SocialProvider, ProviderConfig> = {
  APPLE: { issuers: ['https://appleid.apple.com'], jwksUrl: 'https://appleid.apple.com/auth/keys' },
  GOOGLE: {
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
    jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
  },
}

const truthy = (v: unknown) => v === true || v === 'true'

export class JwksOidcVerifier implements OidcVerifier {
  private readonly keys: Record<SocialProvider, JWTVerifyGetKey>
  private readonly audiences: Record<SocialProvider, string[]>

  /**
   * `keyOverrides` lets tests supply a local JWKS; in production keys are fetched from the
   * provider and cached in-process by jose (with a cooldown between refetches).
   */
  constructor(
    env: Pick<Env, 'APPLE_CLIENT_IDS' | 'GOOGLE_CLIENT_IDS'>,
    keyOverrides: Partial<Record<SocialProvider, JWTVerifyGetKey>> = {},
  ) {
    const remote = (p: SocialProvider) =>
      keyOverrides[p] ??
      createRemoteJWKSet(new URL(PROVIDERS[p].jwksUrl), {
        timeoutDuration: 5000,
        cooldownDuration: 30_000,
        cacheMaxAge: 6 * 60 * 60 * 1000,
      })
    this.keys = { APPLE: remote('APPLE'), GOOGLE: remote('GOOGLE') }
    this.audiences = { APPLE: env.APPLE_CLIENT_IDS, GOOGLE: env.GOOGLE_CLIENT_IDS }
  }

  async verify(provider: SocialProvider, idToken: string, nonce: string): Promise<VerifiedIdentity> {
    const audience = this.audiences[provider]
    if (audience.length === 0) throw new OidcError(`${provider} sign-in is not configured`)

    let payload: JWTPayload
    try {
      ;({ payload } = await jwtVerify(idToken, this.keys[provider], {
        algorithms: ['RS256', 'ES256'],
        issuer: PROVIDERS[provider].issuers,
        audience,
        requiredClaims: ['sub', 'exp', 'iat'],
        clockTolerance: 5,
      }))
    } catch {
      throw new OidcError('Invalid identity token')
    }

    // The token's nonce must be the client's raw nonce or its SHA-256 hex (Apple/Google flows differ).
    const tokenNonce = typeof payload.nonce === 'string' ? payload.nonce : null
    if (!tokenNonce || !(safeEqual(tokenNonce, nonce) || safeEqual(tokenNonce, sha256Hex(nonce)))) {
      throw new OidcError('Nonce mismatch')
    }

    const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : null
    return {
      provider,
      subject: payload.sub as string,
      email,
      emailVerified: email !== null && truthy(payload.email_verified),
      isPrivateRelay: truthy(payload.is_private_email) || (email?.endsWith('@privaterelay.appleid.com') ?? false),
    }
  }
}
