import { appleAppSiteAssociation } from '@/lib/deep-links'

export const dynamic = 'force-dynamic'

export function GET() {
  return Response.json(appleAppSiteAssociation(), {
    headers: { 'Cache-Control': 'public, max-age=3600' },
  })
}
