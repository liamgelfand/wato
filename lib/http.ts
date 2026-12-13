/**
 * Parse a JSON request body without throwing. Returns `undefined` for an empty/malformed body so
 * the caller's schema validation turns it into a 400 instead of an unhandled 500.
 */
export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json()
  } catch {
    return undefined
  }
}
