import type { MetadataRoute } from 'next'
import { siteUrl } from '@/lib/site'

export default function sitemap(): MetadataRoute.Sitemap {
  return ['', '/privacy', '/terms', '/safety', '/support'].map((path) => ({ url: `${siteUrl()}${path}` }))
}
