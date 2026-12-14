/** Public web origin that serves /d/[id] (clip preview + app deep link). A public identifier, not a secret. */
export const WEB_URL = (process.env.EXPO_PUBLIC_WEB_URL ?? 'https://wato.app').replace(/\/+$/, '')

/** Share link for a posted clip. The id is the attempt id, which is what the web page resolves. */
export function clipShareUrl(attemptId: string) {
  return `${WEB_URL}/d/${encodeURIComponent(attemptId)}`
}

export function clipShareMessage(dareTitle: string, attemptId: string) {
  return `"${dareTitle}" on Wato ${clipShareUrl(attemptId)}`
}
