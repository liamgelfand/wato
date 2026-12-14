export function LegalPage({
  title,
  updated,
  draft = true,
  children,
}: {
  title: string
  updated: string
  draft?: boolean
  children: React.ReactNode
}) {
  return (
    <article className="wrap prose">
      {draft && (
        <p className="draft" role="note">
          <strong>DRAFT, pending legal review.</strong> This document is not final and is not yet in effect. Bracketed
          items are placeholders.
        </p>
      )}
      <h1>{title}</h1>
      <p className="meta">Last updated: {updated}</p>
      {children}
    </article>
  )
}
