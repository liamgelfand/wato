import { appleAppSiteAssociation, assetLinks, clipAppUrl, isValidClipId } from '@/lib/deep-links'

describe('clip ids', () => {
  it('accepts url-safe ids and rejects everything else', () => {
    expect(isValidClipId('abc123_-XYZ')).toBe(true)
    expect(isValidClipId('short')).toBe(false)
    expect(isValidClipId('../../etc/passwd')).toBe(false)
    expect(isValidClipId('a'.repeat(65))).toBe(false)
  })

  it('builds the app scheme link', () => {
    expect(clipAppUrl('abc123')).toBe('wato://d/abc123')
  })
})

describe('association files', () => {
  it('claims /d/* for iOS', () => {
    const aasa = appleAppSiteAssociation()
    expect(aasa.applinks.details[0].paths).toEqual(['/d/*'])
    expect(aasa.applinks.details[0].appID).toMatch(/\./)
  })

  it('declares an android_app target', () => {
    const [link] = assetLinks()
    expect(link.target.namespace).toBe('android_app')
    expect(link.relation).toContain('delegate_permission/common.handle_all_urls')
  })
})
