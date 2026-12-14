import Link from 'next/link'

export function SiteHeader() {
  return (
    <header className="header">
      <div className="wrap header-row">
        <Link href="/" className="logo" aria-label="Wato home">
          wato<span aria-hidden="true">.</span>
        </Link>
        <nav aria-label="Primary" className="nav">
          <Link href="/safety">Safety</Link>
          <Link href="/support">Support</Link>
          <Link href="/#join" className="btn btn-sm">Get early access</Link>
        </nav>
      </div>
    </header>
  )
}
