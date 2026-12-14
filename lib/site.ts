export const SITE = {
  name: 'Wato',
  tagline: 'Dare your friends. Film it. Send the clip.',
  supportEmail: 'support@wato.app',
  safetyEmail: 'safety@wato.app',
  privacyEmail: 'privacy@wato.app',
  // Placeholder store URLs until the listings exist.
  iosStoreUrl: process.env.NEXT_PUBLIC_IOS_STORE_URL || '',
  androidStoreUrl: process.env.NEXT_PUBLIC_ANDROID_STORE_URL || '',
  appScheme: 'wato',
} as const

export function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/$/, '')
}

/** Placeholder identifiers: replace via env once the Apple and Google accounts exist. */
export function appIds() {
  return {
    ios: process.env.IOS_APP_ID || 'TEAMID.com.wato.app',
    androidPackage: process.env.ANDROID_PACKAGE || 'com.wato.app',
    androidSha256: process.env.ANDROID_SHA256_FINGERPRINT || 'REPLACE_WITH_RELEASE_SIGNING_SHA256',
  }
}
