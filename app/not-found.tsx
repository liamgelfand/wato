import Link from 'next/link'

export default function NotFound() {
  return (
    <section className="wrap hero">
      <h1>Nothing here.</h1>
      <p className="lede">That page does not exist or the link has expired.</p>
      <Link className="btn" href="/">Back home</Link>
    </section>
  )
}
