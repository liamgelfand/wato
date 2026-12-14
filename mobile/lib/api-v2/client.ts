import { apiErrorSchema } from '@wato/contracts'
import { ApiError } from './errors'

/** Anything with a zod-style `parse`; keeps this module free of a direct zod dependency. */
export type Parser<T> = { parse(data: unknown): T }

/** What the client needs from the session layer. */
export type TokenSource = {
  getAccessToken(): string | null
  /**
   * Obtain a fresh access token. `stale` is the token that just got a 401 (or null if there was none);
   * implementations must not rotate again if the current token already differs from it.
   * Resolves null when the session is gone.
   */
  refresh(stale: string | null): Promise<string | null>
}

export type ApiClientOptions = {
  baseUrl: string
  tokens?: TokenSource
  fetch?: typeof fetch
  timeoutMs?: number
}

export type RequestOptions<T> = {
  query?: Record<string, string | number | boolean | undefined | null>
  body?: unknown
  /** Response parser. Omit for 204 / ignored bodies. */
  schema?: Parser<T>
  /** Attach the access token and refresh on 401. Default true. */
  auth?: boolean
  signal?: AbortSignal
}

export type ApiClient = ReturnType<typeof createApiClient>

export function createApiClient(opts: ApiClientOptions) {
  const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis)
  const timeoutMs = opts.timeoutMs ?? 20_000
  const baseUrl = opts.baseUrl.replace(/\/+$/, '')

  function buildUrl(path: string, query: RequestOptions<unknown>['query']) {
    const params = new URLSearchParams()
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== null && v !== '') params.set(k, String(v))
    }
    const qs = params.toString()
    return `${baseUrl}${path}${qs ? `?${qs}` : ''}`
  }

  async function send(method: string, path: string, o: RequestOptions<unknown>, token: string | null) {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (o.body !== undefined) headers['Content-Type'] = 'application/json'
    if (token) headers.Authorization = `Bearer ${token}`

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const onAbort = () => controller.abort()
    o.signal?.addEventListener('abort', onAbort)
    try {
      return await doFetch(buildUrl(path, o.query), {
        method,
        headers,
        body: o.body === undefined ? undefined : JSON.stringify(o.body),
        signal: controller.signal,
      })
    } catch (e) {
      if (o.signal?.aborted) throw e
      const timedOut = controller.signal.aborted
      throw new ApiError({
        status: 0,
        code: timedOut ? 'TIMEOUT' : 'NETWORK_ERROR',
        message: timedOut ? 'Request timed out' : 'Network request failed',
      })
    } finally {
      clearTimeout(timer)
      o.signal?.removeEventListener('abort', onAbort)
    }
  }

  async function toError(res: Response): Promise<ApiError> {
    const retryHeader = Number(res.headers.get('retry-after'))
    const retryAfter = Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : undefined
    const body: unknown = await res.json().catch(() => null)
    const parsed = apiErrorSchema.safeParse(body)
    if (parsed.success) {
      const { code, message, requestId, details } = parsed.data.error
      return new ApiError({ status: res.status, code, message, requestId, details, retryAfter })
    }
    return new ApiError({
      status: res.status,
      code: res.status === 429 ? 'RATE_LIMITED' : 'HTTP_ERROR',
      message: `Request failed (${res.status})`,
      retryAfter,
    })
  }

  async function request<T = void>(method: string, path: string, o: RequestOptions<T> = {}): Promise<T> {
    const useAuth = o.auth !== false && !!opts.tokens
    let token = useAuth ? opts.tokens!.getAccessToken() : null
    // A restored session has no access token yet: get one before the first call.
    if (useAuth && !token) token = await opts.tokens!.refresh(null)

    let res = await send(method, path, o, token)
    if (res.status === 401 && useAuth) {
      const fresh = await opts.tokens!.refresh(token)
      if (fresh) res = await send(method, path, o, fresh)
    }

    if (!res.ok) throw await toError(res)
    if (res.status === 204 || !o.schema) return undefined as T
    const json: unknown = await res.json().catch(() => undefined)
    try {
      return o.schema.parse(json)
    } catch {
      throw new ApiError({
        status: res.status,
        code: 'BAD_RESPONSE',
        message: 'Unexpected response from the server',
        requestId: res.headers.get('x-request-id') ?? undefined,
      })
    }
  }

  return {
    get: <T>(path: string, o?: RequestOptions<T>) => request<T>('GET', path, o),
    post: <T = void>(path: string, o?: RequestOptions<T>) => request<T>('POST', path, o),
    patch: <T = void>(path: string, o?: RequestOptions<T>) => request<T>('PATCH', path, o),
    put: <T = void>(path: string, o?: RequestOptions<T>) => request<T>('PUT', path, o),
    delete: <T = void>(path: string, o?: RequestOptions<T>) => request<T>('DELETE', path, o),
  }
}
