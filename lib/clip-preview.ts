import { z } from 'zod'

const previewSchema = z.object({
  id: z.string(),
  dareText: z.string().max(280),
  creatorName: z.string().max(80),
  groupName: z.string().max(80).optional(),
  thumbnailUrl: z.string().url().startsWith('https://').optional(),
  durationSec: z.number().int().min(0).max(120).optional(),
})

export type ClipPreview = z.infer<typeof previewSchema>

/**
 * Public, privacy-safe preview of a shared clip. The API route is not built yet, so this returns
 * null unless WATO_API_URL is set; the page then renders a generic invite.
 */
export async function fetchClipPreview(id: string): Promise<ClipPreview | null> {
  const base = process.env.WATO_API_URL
  if (!base) return null
  try {
    const res = await fetch(`${base.replace(/\/$/, '')}/v1/clips/${encodeURIComponent(id)}/preview`, {
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(3000),
    })
    if (!res.ok) return null
    const parsed = previewSchema.safeParse(await res.json())
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
