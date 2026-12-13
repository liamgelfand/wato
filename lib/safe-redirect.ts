/** Only same-origin relative paths; anything else (absolute URLs, `//host`, backslash tricks) becomes `/`. */
export function safeInternalPath(href: unknown): string {
  if (typeof href !== 'string') return '/'
  if (!href.startsWith('/') || href.startsWith('//') || href.includes('\\')) return '/'
  return href
}
