import { REALTIME_CLOSE, realtimeServerEventSchema, type RealtimeServerEvent } from '@wato/contracts'
import type { TokenSource } from '../api-v2/client'

type Listener = (event: RealtimeServerEvent) => void

const BACKOFF_MS = [1000, 2000, 5000, 10_000, 30_000]

/** `http://host` becomes `ws://host/realtime`. */
export const realtimeUrl = (apiUrl: string) => `${apiUrl.replace(/\/+$/, '').replace(/^http/, 'ws')}/realtime`

/**
 * One WebSocket per app session. Authenticates with the same access token as REST (first message, never the URL),
 * re-subscribes after reconnects, and backs off when the network or server is down. It runs only while something listens.
 */
export class RealtimeClient {
  private ws: WebSocket | null = null
  private ready = false
  private attempt = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly listeners = new Set<Listener>()
  private readonly clips = new Map<string, number>()

  constructor(
    private readonly url: string,
    private readonly tokens: TokenSource,
    private readonly makeSocket: (url: string) => WebSocket = (u) => new WebSocket(u),
  ) {}

  /** Receive events. Returns an unsubscribe; the socket closes when the last listener leaves. */
  listen(listener: Listener): () => void {
    this.listeners.add(listener)
    this.connect()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) this.stop()
    }
  }

  /** Live comments and reactions for one clip. Reference counted, so two screens can watch the same clip. */
  watchClip(attemptId: string): () => void {
    this.clips.set(attemptId, (this.clips.get(attemptId) ?? 0) + 1)
    if (this.ready) this.sendJson({ type: 'subscribe', attemptId })
    return () => {
      const n = (this.clips.get(attemptId) ?? 1) - 1
      if (n > 0) return void this.clips.set(attemptId, n)
      this.clips.delete(attemptId)
      if (this.ready) this.sendJson({ type: 'unsubscribe', attemptId })
    }
  }

  private emit(event: RealtimeServerEvent) {
    for (const l of this.listeners) l(event)
  }

  private sendJson(msg: unknown) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg))
  }

  private connect() {
    if (this.ws || this.timer || this.listeners.size === 0) return
    void this.open()
  }

  private async open(stale: string | null = null) {
    let token = this.tokens.getAccessToken()
    try {
      if (!token || token === stale) token = await this.tokens.refresh(stale)
    } catch {
      token = null
    }
    if (this.listeners.size === 0) return
    if (!token) return this.retry()
    const ws = this.makeSocket(this.url)
    this.ws = ws
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token }))
    ws.onmessage = (e) => {
      const parsed = realtimeServerEventSchema.safeParse(safeJson(String(e.data)))
      if (!parsed.success) return
      if (parsed.data.type === 'ready') {
        this.ready = true
        this.attempt = 0
        for (const id of this.clips.keys()) this.sendJson({ type: 'subscribe', attemptId: id })
      }
      this.emit(parsed.data)
    }
    ws.onerror = () => undefined
    ws.onclose = (e) => {
      if (this.ws !== ws) return
      this.ws = null
      this.ready = false
      if (this.listeners.size === 0) return
      // 4401: the access token expired. Refresh now rather than after a backoff. 4403: this account may not connect.
      if (e.code === REALTIME_CLOSE.UNAUTHENTICATED) return void this.open(token)
      if (e.code === REALTIME_CLOSE.FORBIDDEN) return
      this.retry()
    }
  }

  private retry() {
    const delay = BACKOFF_MS[Math.min(this.attempt++, BACKOFF_MS.length - 1)] as number
    this.timer = setTimeout(() => {
      this.timer = null
      this.connect()
    }, delay)
  }

  private stop() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const ws = this.ws
    this.ws = null
    this.ready = false
    ws?.close()
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
