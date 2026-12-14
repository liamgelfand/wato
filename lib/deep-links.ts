import { SITE, appIds, siteUrl } from './site'

export const CLIP_ID_PATTERN = /^[A-Za-z0-9_-]{6,64}$/

export function isValidClipId(id: string): boolean {
  return CLIP_ID_PATTERN.test(id)
}

export function clipWebUrl(id: string): string {
  return `${siteUrl()}/d/${id}`
}

export function clipAppUrl(id: string): string {
  return `${SITE.appScheme}://d/${id}`
}

export function appleAppSiteAssociation() {
  const { ios } = appIds()
  return {
    applinks: { apps: [], details: [{ appID: ios, paths: ['/d/*'] }] },
    webcredentials: { apps: [ios] },
  }
}

export function assetLinks() {
  const { androidPackage, androidSha256 } = appIds()
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: androidPackage,
        sha256_cert_fingerprints: [androidSha256],
      },
    },
  ]
}
