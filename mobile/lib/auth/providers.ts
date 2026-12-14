import { Platform } from 'react-native'

/** What the API's /auth/apple and /auth/google need from the provider. */
export type SocialCredential = {
  idToken: string
  /** The raw nonce. The provider was given its SHA-256 hex; the token carries that hash. */
  nonce: string
  fullName?: { givenName?: string; familyName?: string }
}

/** Thin seam over the native sign-in SDKs so screens and the auth service can be tested with a fake. */
export interface SocialAuthProvider {
  id: 'apple' | 'google'
  /** False when the platform or configuration cannot offer this provider; hide the button. */
  isAvailable(): Promise<boolean>
  /** Resolves null when the user cancels. Throws for real failures. */
  signIn(): Promise<SocialCredential | null>
}

async function newNonce() {
  const Crypto = await import('expo-crypto')
  const bytes = Crypto.getRandomBytes(32)
  const raw = Array.from(bytes, (b: number) => b.toString(16).padStart(2, '0')).join('')
  const hashed = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, raw)
  return { raw, hashed }
}

export const appleProvider: SocialAuthProvider = {
  id: 'apple',
  async isAvailable() {
    if (Platform.OS !== 'ios') return false
    const Apple = await import('expo-apple-authentication')
    return Apple.isAvailableAsync()
  },
  async signIn() {
    const Apple = await import('expo-apple-authentication')
    const { raw, hashed } = await newNonce()
    try {
      const res = await Apple.signInAsync({
        requestedScopes: [Apple.AppleAuthenticationScope.FULL_NAME, Apple.AppleAuthenticationScope.EMAIL],
        nonce: hashed,
      })
      if (!res.identityToken) throw new Error('Apple did not return an identity token')
      return {
        idToken: res.identityToken,
        nonce: raw,
        fullName: {
          givenName: res.fullName?.givenName ?? undefined,
          familyName: res.fullName?.familyName ?? undefined,
        },
      }
    } catch (e) {
      if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return null
      throw e
    }
  },
}

// Client ids are public identifiers, not secrets; they come from build-time env.
function googleClientId() {
  const env = process.env
  if (Platform.OS === 'ios') return env.EXPO_PUBLIC_GOOGLE_CLIENT_ID_IOS
  if (Platform.OS === 'android') return env.EXPO_PUBLIC_GOOGLE_CLIENT_ID_ANDROID
  return env.EXPO_PUBLIC_GOOGLE_CLIENT_ID_WEB
}

export const googleProvider: SocialAuthProvider = {
  id: 'google',
  async isAvailable() {
    return !!googleClientId()
  },
  async signIn() {
    const clientId = googleClientId()
    if (!clientId) throw new Error('Google sign-in is not configured')
    const AuthSession = await import('expo-auth-session')
    const { raw, hashed } = await newNonce()
    const discovery = await AuthSession.fetchDiscoveryAsync('https://accounts.google.com')
    const request = new AuthSession.AuthRequest({
      clientId,
      redirectUri: AuthSession.makeRedirectUri({ scheme: 'wato', path: 'oauthredirect' }),
      responseType: AuthSession.ResponseType.IdToken,
      scopes: ['openid', 'profile', 'email'],
      extraParams: { nonce: hashed },
    })
    const result = await request.promptAsync(discovery)
    if (result.type === 'cancel' || result.type === 'dismiss') return null
    if (result.type !== 'success' || !result.params.id_token) throw new Error('Google sign-in failed')
    return { idToken: result.params.id_token, nonce: raw }
  },
}

export const socialProviders: SocialAuthProvider[] = [appleProvider, googleProvider]
