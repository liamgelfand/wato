import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { StoreButtons } from '@/components/store-buttons'
import { clipAppUrl, clipWebUrl, isValidClipId } from '@/lib/deep-links'
import { fetchClipPreview } from '@/lib/clip-preview'

type Props = { params: Promise<{ id: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params
  if (!isValidClipId(id)) return {}
  const clip = await fetchClipPreview(id)
  const title = clip ? `${clip.creatorName} did a dare on Wato` : 'You got dared on Wato'
  const description = clip ? clip.dareText : 'Open the clip in Wato, or get the app to see it and dare back.'
  return {
    title,
    description,
    robots: { index: false, follow: false },
    alternates: { canonical: clipWebUrl(id) },
    openGraph: {
      title,
      description,
      url: clipWebUrl(id),
      type: 'website',
      // Without a thumbnail, the app-wide /opengraph-image is used.
      ...(clip?.thumbnailUrl ? { images: [{ url: clip.thumbnailUrl }] } : {}),
    },
    twitter: { card: 'summary_large_image', title, description },
    other: { 'al:ios:url': clipAppUrl(id), 'al:android:url': clipAppUrl(id) },
  }
}

export default async function ClipPage({ params }: Props) {
  const { id } = await params
  if (!isValidClipId(id)) notFound()
  const clip = await fetchClipPreview(id)

  return (
    <section className="wrap clip">
      <div className="clip-card">
        {clip?.thumbnailUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={clip.thumbnailUrl} alt={`Thumbnail of ${clip.creatorName}'s clip`} width={360} height={640} />
        ) : (
          <div className="clip-placeholder" aria-hidden="true">▶</div>
        )}
      </div>
      <div className="clip-copy">
        <p className="eyebrow">{clip?.groupName ? `Posted in ${clip.groupName}` : 'A friend sent you a clip'}</p>
        <h1>{clip ? `${clip.creatorName} took the dare.` : 'You got dared.'}</h1>
        {clip && <p className="lede">&ldquo;{clip.dareText}&rdquo;</p>}
        <p>Watch it, react, and dare them back in Wato. Wato is 18+.</p>
        <a className="btn" href={clipAppUrl(id)}>Open in Wato</a>
        <p className="small">Don&apos;t have the app yet?</p>
        <StoreButtons />
      </div>
    </section>
  )
}
