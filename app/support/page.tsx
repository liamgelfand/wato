import type { Metadata } from 'next'
import { SITE } from '@/lib/site'

export const metadata: Metadata = { title: 'Support', description: 'Contact Wato support.' }

export default function SupportPage() {
  return (
    <article className="wrap prose">
      <h1>Support</h1>
      <p>We read every message. Expect a reply within [2] business days.</p>
      <h2>General help and account issues</h2>
      <p><a href={`mailto:${SITE.supportEmail}`}>{SITE.supportEmail}</a></p>
      <h2>Safety reports and appeals</h2>
      <p><a href={`mailto:${SITE.safetyEmail}`}>{SITE.safetyEmail}</a>. Include a link or screenshot if you can.</p>
      <h2>Privacy requests</h2>
      <p><a href={`mailto:${SITE.privacyEmail}`}>{SITE.privacyEmail}</a></p>
      <h2>Delete your account</h2>
      <p>In the app, open Settings and choose Delete account. If you cannot sign in, email support from the address on the account.</p>
    </article>
  )
}
