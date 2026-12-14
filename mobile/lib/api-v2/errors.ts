export type ApiErrorDetail = { path: string; message: string }

/** Any failed call to the v2 API, including transport failures (status 0). */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly requestId?: string
  readonly details: ApiErrorDetail[]
  /** Seconds from a `Retry-After` header, when the server sent one. */
  readonly retryAfter?: number

  constructor(init: {
    status: number
    code: string
    message: string
    requestId?: string
    details?: ApiErrorDetail[]
    retryAfter?: number
  }) {
    super(init.message)
    this.name = 'ApiError'
    this.status = init.status
    this.code = init.code
    this.requestId = init.requestId
    this.details = init.details ?? []
    this.retryAfter = init.retryAfter
  }

  get isNetwork() {
    return this.code === 'NETWORK_ERROR' || this.code === 'TIMEOUT'
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError
}

const FRIENDLY: Record<string, string> = {
  NETWORK_ERROR: "Can't reach Wato. Check your connection and try again.",
  TIMEOUT: 'That took too long. Try again.',
  RATE_LIMITED: 'Too many tries. Wait a moment and try again.',
  UNDERAGE: 'Wato is for people 18 and over.',
  AGE_REQUIRED: 'Confirm your date of birth to create your account.',
  AGE_CONFIRMATION_REQUIRED: 'Confirm your age to continue.',
  USERNAME_TAKEN: 'That username is taken.',
}

function formatWait(seconds: number) {
  if (seconds < 90) return `${Math.max(1, Math.round(seconds))}s`
  return `${Math.round(seconds / 60)} min`
}

/** Copy for a toast or inline error. Never leaks server internals. */
export function describeError(e: unknown, fallback = 'Something went wrong. Try again.'): string {
  if (!isApiError(e)) return fallback
  if (e.status === 429) {
    return e.retryAfter ? `Too many tries. Try again in ${formatWait(e.retryAfter)}.` : FRIENDLY.RATE_LIMITED
  }
  if (FRIENDLY[e.code]) return FRIENDLY[e.code]
  if (e.status >= 500) return fallback
  return e.message || fallback
}

/** Field-level messages from a VALIDATION_ERROR, keyed by field path. */
export function fieldErrors(e: unknown): Record<string, string> {
  if (!isApiError(e)) return {}
  const out: Record<string, string> = {}
  for (const d of e.details) if (!(d.path in out)) out[d.path] = d.message
  return out
}
