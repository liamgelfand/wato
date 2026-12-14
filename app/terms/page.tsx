import type { Metadata } from 'next'
import { LegalPage } from '@/components/legal-page'
import { SITE } from '@/lib/site'

export const metadata: Metadata = { title: 'Terms of Service (draft)' }

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" updated="[date of publication]">
      <h2>1. Agreement</h2>
      <p>
        By creating an account or using Wato ([legal entity name]) you agree to these Terms, the{' '}
        <a href="/privacy">Privacy Policy</a> and the <a href="/safety">Community Guidelines</a>.
      </p>

      <h2>2. Eligibility: 18+</h2>
      <p>You must be at least 18 years old. You must give an accurate date of birth. We may verify age and .edu status and may suspend accounts that fail verification.</p>

      <h2>3. Your content</h2>
      <p>
        You own the clips and text you post (&quot;User Content&quot;). You grant Wato a worldwide, non-exclusive,
        royalty-free licence to host, process, transcode, display and share it as needed to operate the service,
        including through share links you create. [Scope and duration of licence to be confirmed by counsel.]
      </p>
      <p>You are responsible for your User Content. Only record yourself, or people who have clearly agreed to be filmed.</p>

      <h2>4. Rules</h2>
      <p>
        You must follow the Community Guidelines, including the dare policy. You must not post content that is
        illegal, dangerous, sexual, harassing, hateful or that involves hazing, or that infringes anyone&apos;s rights.
        You must not evade bans, create accounts to circumvent rate limits, or scrape the service.
      </p>

      <h2>5. Moderation</h2>
      <p>
        We use automated screening and human review. We may remove content, restrict features or suspend accounts. You
        can report content and block users in the app. Reports are reviewed, and we act on clear violations promptly.
        You may appeal a decision by emailing <a href={`mailto:${SITE.safetyEmail}`}>{SITE.safetyEmail}</a>.
      </p>

      <h2>6. Assumption of risk</h2>
      <p>
        You decide what you do. Wato does not ask anyone to do anything unsafe, and you should decline any dare that
        feels unsafe. [Risk and liability language to be completed by counsel.]
      </p>

      <h2>7. Termination</h2>
      <p>You may delete your account at any time. We may suspend or end access for violations of these Terms.</p>

      <h2>8. Disclaimers and liability</h2>
      <p>[Warranty disclaimer and limitation of liability to be drafted by counsel.]</p>

      <h2>9. Governing law and disputes</h2>
      <p>
        [Governing law: State of Connecticut, United States. Venue, arbitration and class-action terms to be decided by
        counsel. Consumer-protection carve-outs for Quebec and other Canadian residents to be added.]
      </p>

      <h2>10. Contact</h2>
      <p><a href={`mailto:${SITE.supportEmail}`}>{SITE.supportEmail}</a></p>
    </LegalPage>
  )
}
