import type { Metadata } from 'next'
import { LegalPage } from '@/components/legal-page'
import { SITE } from '@/lib/site'

export const metadata: Metadata = {
  title: 'Safety & Community Guidelines',
  description: 'The dare policy and community rules for Wato.',
}

export default function SafetyPage() {
  return (
    <LegalPage title="Safety and Community Guidelines" updated="[date of publication]" draft={false}>
      <p>Wato is about fun with friends. Nobody should get hurt, embarrassed against their will, or pressured.</p>

      <h2>Dare policy</h2>
      <p>These dares are not allowed, and the app blocks or removes them:</p>
      <ul>
        <li><strong>Dangerous:</strong> anything that risks injury, such as stunts, heights, traffic, fire, choking or dangerous substances.</li>
        <li><strong>Illegal:</strong> trespassing, theft, vandalism, driving offences, underage drinking or drugs.</li>
        <li><strong>Alcohol:</strong> drinking challenges and chugging of any kind.</li>
        <li><strong>Sexual or nude:</strong> any sexual content or exposure.</li>
        <li><strong>Hazing:</strong> anything that is an initiation ritual or requires someone to prove membership.</li>
        <li><strong>Non-consenting people:</strong> filming, touching or involving anyone who has not clearly agreed, including pranks on strangers.</li>
        <li><strong>Harassment:</strong> targeting, humiliating or discriminating against a person or group.</li>
      </ul>
      <p>Use the template library for ideas that are always fine. Custom dares are checked before they send.</p>

      <h2>Your control</h2>
      <ul>
        <li><strong>Declining is private.</strong> Nobody is told, and there is no penalty.</li>
        <li><strong>Block and mute</strong> anyone, any time.</li>
        <li><strong>Report</strong> any dare, clip or user from the app.</li>
        <li>Clips are filmed in the app, 10 to 30 seconds, and go only to groups you pick.</li>
      </ul>

      <h2>Moderation</h2>
      <p>
        Clips are screened automatically and flagged items go to a human review queue. We remove violations, and
        repeat or serious violations lead to suspension. If you are in immediate danger, call your local emergency
        number (911 in the US and Canada).
      </p>

      <h2>Report a problem</h2>
      <p>Email <a href={`mailto:${SITE.safetyEmail}`}>{SITE.safetyEmail}</a> with a link or screenshot. You must be 18 or older to use Wato.</p>
    </LegalPage>
  )
}
