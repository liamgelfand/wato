import Link from 'next/link'
import { SITE } from '@/lib/site'

export function SiteFooter() {
  return (
    <footer className="footer">
      <div className="wrap footer-row">
        <p>Wato is 18+. Not affiliated with the University of Connecticut.</p>
        <nav aria-label="Footer">
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/safety">Safety</Link>
          <Link href="/support">Support</Link>
          <a href={`mailto:${SITE.supportEmail}`}>{SITE.supportEmail}</a>
        </nav>
      </div>
    </footer>
  )
}
