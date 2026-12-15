import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { LEGAL_LINKS } from './legal'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file: string) => JSON.parse(readFileSync(join(root, file), 'utf8'))

/** Store review rejects missing purpose strings, a missing privacy manifest, or Google-only sign-in. */
describe('store configuration', () => {
  const { expo } = read('app.json')

  it('declares bundle ids and Sign in with Apple', () => {
    assert.equal(expo.ios.bundleIdentifier, 'com.wato.app')
    assert.equal(expo.android.package, 'com.wato.app')
    assert.equal(expo.ios.usesAppleSignIn, true)
    assert.ok(expo.plugins.includes('expo-apple-authentication'))
  })

  it('explains camera, microphone and photo access in plain words', () => {
    const plugin = (name: string) => expo.plugins.find((p: unknown) => Array.isArray(p) && p[0] === name)[1]
    for (const text of [
      plugin('expo-camera').cameraPermission,
      plugin('expo-camera').microphonePermission,
      plugin('expo-image-picker').photosPermission,
      plugin('expo-image-picker').cameraPermission,
      plugin('expo-image-picker').microphonePermission,
    ]) {
      assert.match(text, /^Wato uses your .{10,}/)
    }
  })

  it('ships a privacy manifest that declares no tracking', () => {
    const manifest = expo.ios.privacyManifests
    assert.equal(manifest.NSPrivacyTracking, false)
    assert.ok(manifest.NSPrivacyAccessedAPITypes.length > 0)
    assert.ok(manifest.NSPrivacyCollectedDataTypes.every((d: { NSPrivacyCollectedDataTypeTracking: boolean }) => d.NSPrivacyCollectedDataTypeTracking === false))
  })

  it('requests only the Android permissions it uses', () => {
    assert.deepEqual([...expo.android.permissions].sort(), ['android.permission.CAMERA', 'android.permission.POST_NOTIFICATIONS', 'android.permission.RECORD_AUDIO'])
  })

  it('has build profiles for development, preview and production without credentials', () => {
    const raw = readFileSync(join(root, 'eas.json'), 'utf8')
    const eas = JSON.parse(raw)
    for (const profile of ['development', 'preview', 'production']) assert.ok(eas.build[profile], profile)
    assert.equal(eas.build.production.autoIncrement, true)
    assert.doesNotMatch(raw, /password|secret|token|BEGIN/i)
  })
})

describe('legal links', () => {
  it('point at the web pages that exist', () => {
    assert.deepEqual(LEGAL_LINKS.map((l) => new URL(l.url).pathname), ['/terms', '/privacy', '/safety', '/support'])
  })
})
