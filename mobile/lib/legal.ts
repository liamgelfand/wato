import { WEB_URL } from './dares/share'

/** The public legal pages served by the web app (app/terms, app/privacy, app/safety, app/support). */
export const LEGAL_LINKS = [
  { id: 'terms', label: 'Terms', url: `${WEB_URL}/terms` },
  { id: 'privacy', label: 'Privacy Policy', url: `${WEB_URL}/privacy` },
  { id: 'safety', label: 'Safety', url: `${WEB_URL}/safety` },
  { id: 'support', label: 'Support', url: `${WEB_URL}/support` },
] as const

export type LegalLinkId = (typeof LEGAL_LINKS)[number]['id']

export const legalUrl = (id: LegalLinkId) => LEGAL_LINKS.find((l) => l.id === id)!.url
