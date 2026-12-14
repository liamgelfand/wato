import type { Metadata } from 'next'
import { LegalPage } from '@/components/legal-page'
import { SITE } from '@/lib/site'

export const metadata: Metadata = { title: 'Privacy Policy (draft)' }

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated="[date of publication]">
      <h2>1. Who we are</h2>
      <p>
        Wato ([legal entity name, address]) operates the Wato app and website. Privacy contact:{' '}
        <a href={`mailto:${SITE.privacyEmail}`}>{SITE.privacyEmail}</a>.
      </p>

      <h2>2. Who can use Wato</h2>
      <p>
        Wato is for people aged 18 or older. We ask for your date of birth at sign-up and do not knowingly collect
        personal information from anyone under 18. If we learn that an account belongs to someone under 18, we delete it.
      </p>

      <h2>3. What we collect</h2>
      <ul>
        <li>Account data: email address, username, date of birth, campus (from a verified .edu address), and sign-in identifiers from Apple or Google if you use them.</li>
        <li>Content you create: dares, video clips, captions, reactions, comments and group memberships.</li>
        <li>Device and usage data: device identifiers, push notification tokens, IP address, app version and diagnostics.</li>
        <li>Safety data: reports, blocks, moderation decisions and automated screening results.</li>
        <li>Waitlist data: the email address you give us on this website.</li>
      </ul>

      <h2>4. How we use it</h2>
      <p>
        To run the service, verify eligibility, deliver notifications, keep the community safe, moderate content, prevent
        abuse and fraud, and meet legal obligations. [Legal basis for each purpose to be confirmed.]
      </p>

      <h2>5. Sharing</h2>
      <p>
        Clips are visible to the groups you post them to, and to anyone with a share link you create. We use service
        providers for hosting, video processing, email and push delivery under contract. We do not sell personal
        information. [Provider list to be added.]
      </p>

      <h2>6. Retention and deletion</h2>
      <p>
        You can delete your account in the app. Deleted accounts are removed after a short grace period of [30] days.
        Some safety records may be kept longer where required by law. [Retention schedule to be confirmed.]
      </p>

      <h2>7. Your rights</h2>
      <p>Depending on where you live you may have the right to access, correct, delete or export your data, and to object to certain uses. Contact us at the address above.</p>

      <h2>8. Regional notices (placeholders)</h2>
      <h3>Connecticut (United States)</h3>
      <p>[Connecticut Data Privacy Act disclosures, including rights requests and appeals, to be completed by counsel.]</p>
      <h3>Quebec (Canada)</h3>
      <p>[Law 25 disclosures, including the privacy officer, cross-border transfer notice and consent language, to be completed by counsel.]</p>
      <h3>Canada (PIPEDA)</h3>
      <p>[PIPEDA accountability, consent and access-request language to be completed by counsel.]</p>

      <h2>9. Security</h2>
      <p>We use encryption in transit, access controls and rate limiting. No system is perfectly secure.</p>

      <h2>10. Changes</h2>
      <p>We will post changes here and, for material changes, notify you in the app.</p>
    </LegalPage>
  )
}
