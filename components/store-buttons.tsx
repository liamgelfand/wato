import { SITE } from '@/lib/site'

function Store({ href, label, store }: { href: string; label: string; store: string }) {
  if (!href) {
    return (
      <span className="store store-soon">
        <small>Coming soon</small>
        <strong>{store}</strong>
      </span>
    )
  }
  return (
    <a className="store" href={href} rel="noopener">
      <small>{label}</small>
      <strong>{store}</strong>
    </a>
  )
}

export function StoreButtons() {
  return (
    <div className="stores">
      <Store href={SITE.iosStoreUrl} label="Download on the" store="App Store" />
      <Store href={SITE.androidStoreUrl} label="Get it on" store="Google Play" />
    </div>
  )
}
