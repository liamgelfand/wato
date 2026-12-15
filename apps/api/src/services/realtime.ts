import type { IncomingMessage, Server } from 'node:http'
import type { Duplex } from 'node:stream'
import type { FastifyBaseLogger } from 'fastify'
import {
  REALTIME_CLOSE,
  realtimeClientMessageSchema,
  type Comment,
  type Message,
  type ReactionType,
  type RealtimeServerEvent,
} from '@wato/contracts'
import { WebSocket, WebSocketServer, type RawData } from 'ws'
import { AppError } from '../lib/errors.js'
import { authenticateToken, loadSessionUser, type AppContext, type AuthUser } from '../lib/router.js'
import { findViewableClip } from './clip-social.js'

export const REALTIME_PATH = '/realtime'

const AUTH_TIMEOUT_MS = 5_000
const SWEEP_INTERVAL_MS = 60_000
const MAX_PAYLOAD_BYTES = 2048
const MAX_SOCKETS = 20_000
const MAX_SOCKETS_PER_USER = 5
const MAX_SUBSCRIPTIONS = 5
const MAX_BUFFERED_BYTES = 1024 * 1024
/** Inbound messages allowed per socket per window; beyond that the socket is closed. */
const INBOUND_MAX = 40
const INBOUND_WINDOW_MS = 10_000
const CONNECT_RULE = { name: 'realtime-connect-ip', max: 60, windowSec: 60 }

interface Client {
  ws: WebSocket
  user: AuthUser | null
  authing: boolean
  alive: boolean
  /** Clips this socket gets live comments and reactions for. */
  subs: Set<string>
  inboundCount: number
  inboundSince: number
  authTimer: NodeJS.Timeout
  /** Handles one inbound message at a time so subscribe and unsubscribe keep their order. */
  queue: Promise<void>
}

/**
 * Live comments, reactions and new DMs over one WebSocket per device (single API process: a Redis
 * pub/sub fan-out is the next step for multiple instances). The socket authenticates with the same
 * access token as REST, sent as its first message so the token never appears in a URL or log. Every
 * delivery re-checks the rules REST enforces: hidden content and blocked or muted authors are never sent.
 */
export class RealtimeHub {
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES })
  private readonly clients = new Set<Client>()
  private sweeper: NodeJS.Timeout | null = null
  /** Monotonic counters for /metrics. */
  readonly stats = { connections: 0, inbound: 0, sent: 0, slowConsumers: 0 }

  constructor(
    private readonly getCtx: () => AppContext,
    private readonly log: FastifyBaseLogger,
  ) {}

  get connections() {
    return this.clients.size
  }

  attach(server: Server) {
    server.on('upgrade', (req, socket, head) => {
      this.upgrade(req, socket, head).catch((err: unknown) => {
        this.log.error({ err }, 'realtime upgrade failed')
        socket.destroy()
      })
    })
    this.sweeper = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS)
    this.sweeper.unref()
  }

  async close() {
    if (this.sweeper) clearInterval(this.sweeper)
    for (const c of this.clients) {
      clearTimeout(c.authTimer)
      c.ws.terminate()
    }
    this.clients.clear()
    await new Promise<void>((resolve) => this.wss.close(() => resolve()))
  }

  private clientIp(req: IncomingMessage): string {
    const hops = this.getCtx().env.TRUST_PROXY_HOPS
    const forwarded = req.headers['x-forwarded-for']
    if (hops > 0 && typeof forwarded === 'string') {
      const parts = forwarded.split(',').map((p) => p.trim()).filter(Boolean)
      const ip = parts[parts.length - hops]
      if (ip) return ip
    }
    return req.socket.remoteAddress ?? 'unknown'
  }

  private async upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const path = (req.url ?? '').split('?')[0]
    if (path !== REALTIME_PATH) return void socket.destroy()
    const refuse = (status: string, headers = '') => {
      socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n${headers}\r\n`)
      socket.destroy()
    }
    if (this.clients.size >= MAX_SOCKETS) return refuse('503 Service Unavailable')
    try {
      await this.getCtx().limiter.check(CONNECT_RULE, this.clientIp(req))
    } catch (err) {
      if (err instanceof AppError && err.statusCode === 429) return refuse('429 Too Many Requests', `Retry-After: ${err.headers?.['retry-after'] ?? '60'}\r\n`)
      throw err
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws))
  }

  private onConnection(ws: WebSocket) {
    const client: Client = {
      ws,
      user: null,
      authing: false,
      alive: true,
      subs: new Set(),
      inboundCount: 0,
      inboundSince: Date.now(),
      authTimer: setTimeout(() => ws.close(REALTIME_CLOSE.UNAUTHENTICATED, 'auth timeout'), AUTH_TIMEOUT_MS),
      queue: Promise.resolve(),
    }
    this.clients.add(client)
    this.stats.connections += 1
    ws.on('pong', () => (client.alive = true))
    ws.on('error', () => undefined)
    ws.on('close', () => {
      clearTimeout(client.authTimer)
      this.clients.delete(client)
    })
    ws.on('message', (data, isBinary) => {
      this.stats.inbound += 1
      if (isBinary) return ws.close(1003, 'text only')
      const now = Date.now()
      if (now - client.inboundSince > INBOUND_WINDOW_MS) {
        client.inboundSince = now
        client.inboundCount = 0
      }
      if (++client.inboundCount > INBOUND_MAX) return ws.close(REALTIME_CLOSE.RATE_LIMITED, 'too many messages')
      client.queue = client.queue.then(() => this.onMessage(client, data)).catch((err: unknown) => {
        this.log.error({ err }, 'realtime message failed')
        ws.close(1011, 'internal error')
      })
    })
  }

  private send(client: Client, event: RealtimeServerEvent) {
    if (client.ws.readyState !== WebSocket.OPEN) return
    if (client.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      this.stats.slowConsumers += 1
      return client.ws.terminate() // slow consumer
    }
    this.stats.sent += 1
    client.ws.send(JSON.stringify(event))
  }

  private async onMessage(client: Client, data: RawData) {
    let json: unknown
    try {
      json = JSON.parse(data.toString())
    } catch {
      json = null
    }
    const parsed = realtimeClientMessageSchema.safeParse(json)
    if (!client.user) {
      // The first message must be a valid auth message; anything else ends the connection.
      if (!parsed.success || parsed.data.type !== 'auth' || client.authing) return void client.ws.close(REALTIME_CLOSE.UNAUTHENTICATED, 'authenticate first')
      return this.authenticate(client, parsed.data.token)
    }
    if (!parsed.success) return this.send(client, { type: 'error', code: 'BAD_MESSAGE' })
    const msg = parsed.data
    if (msg.type === 'auth') return this.send(client, { type: 'error', code: 'ALREADY_AUTHENTICATED' })
    if (msg.type === 'unsubscribe') {
      client.subs.delete(msg.attemptId)
      return this.send(client, { type: 'unsubscribed', attemptId: msg.attemptId })
    }
    if (client.subs.has(msg.attemptId)) return this.send(client, { type: 'subscribed', attemptId: msg.attemptId })
    if (client.subs.size >= MAX_SUBSCRIPTIONS) return this.send(client, { type: 'error', code: 'TOO_MANY_SUBSCRIPTIONS', attemptId: msg.attemptId })
    // Same visibility as GET /attempts/:id/comments: anything the viewer may not see is a uniform NOT_FOUND.
    if (!(await findViewableClip(this.getCtx().db, client.user.id, msg.attemptId))) {
      return this.send(client, { type: 'error', code: 'NOT_FOUND', attemptId: msg.attemptId })
    }
    client.subs.add(msg.attemptId)
    this.send(client, { type: 'subscribed', attemptId: msg.attemptId })
  }

  private async authenticate(client: Client, token: string) {
    client.authing = true
    let user: AuthUser
    try {
      user = await authenticateToken(this.getCtx(), token)
      if (!user.ageConfirmedAt) throw new AppError(403, 'AGE_CONFIRMATION_REQUIRED', 'Confirm you are 18 or older')
    } catch (err) {
      const forbidden = err instanceof AppError && err.statusCode === 403
      client.ws.close(forbidden ? REALTIME_CLOSE.FORBIDDEN : REALTIME_CLOSE.UNAUTHENTICATED, forbidden ? 'forbidden' : 'unauthenticated')
      if (!(err instanceof AppError)) throw err
      return
    }
    if (client.ws.readyState !== WebSocket.OPEN) return
    clearTimeout(client.authTimer)
    // A device that reconnects (flaky network) replaces its stale socket instead of being locked out.
    const mine = [...this.clients].filter((c) => c.user?.id === user.id)
    for (const stale of mine.slice(0, Math.max(0, mine.length - (MAX_SOCKETS_PER_USER - 1)))) {
      stale.ws.close(REALTIME_CLOSE.REPLACED, 'too many connections')
    }
    client.user = user
    this.send(client, { type: 'ready' })
  }

  /**
   * Housekeeping: drops sockets whose session ended or whose account was banned, drops subscriptions to
   * clips the viewer can no longer see (left the group, unfriended, removed), and pings for liveness.
   * Runs on a timer; also callable directly.
   */
  async sweep() {
    const ctx = this.getCtx()
    await Promise.all(
      [...this.clients].map(async (c) => {
        if (!c.alive) return void c.ws.terminate()
        c.alive = false
        if (c.ws.readyState === WebSocket.OPEN) c.ws.ping()
        if (!c.user) return
        try {
          await loadSessionUser(ctx, { userId: c.user.id, sessionId: c.user.sessionId })
        } catch (err) {
          if (err instanceof AppError) return void c.ws.close(REALTIME_CLOSE.SESSION_ENDED, 'session ended')
          return
        }
        for (const attemptId of [...c.subs]) {
          if (await findViewableClip(ctx.db, c.user.id, attemptId)) continue
          c.subs.delete(attemptId)
          this.send(c, { type: 'unsubscribed', attemptId })
        }
      }),
    ).catch((err: unknown) => this.log.error({ err }, 'realtime sweep failed'))
  }

  // ---- publishing: never throws, so a delivery problem cannot fail the request that caused it ----

  async publishComment(comment: Comment, authorId: string) {
    await this.toClip(comment.attemptId, authorId, { type: 'comment.created', comment }, { honorMutes: true })
  }

  async publishCommentRemoved(attemptId: string, commentId: string, authorId: string) {
    await this.toClip(attemptId, authorId, { type: 'comment.removed', attemptId, commentId }, { honorMutes: false })
  }

  async publishReaction(attemptId: string, actorId: string, reaction: ReactionType | null) {
    await this.toClip(attemptId, actorId, { type: 'reaction', attemptId, reaction }, { honorMutes: false })
  }

  /** A new DM goes to both participants' devices (the sender's other devices stay in sync). */
  async publishMessage(message: Message, participantIds: string[]) {
    const event: RealtimeServerEvent = { type: 'dm.message', message }
    for (const c of this.clients) if (c.user && participantIds.includes(c.user.id)) this.send(c, event)
  }

  private async toClip(attemptId: string, actorId: string, event: RealtimeServerEvent, opts: { honorMutes: boolean }) {
    try {
      const targets = [...this.clients].filter((c) => c.user && c.subs.has(attemptId))
      if (targets.length === 0) return
      const db = this.getCtx().db
      const viewerIds = [...new Set(targets.map((c) => (c.user as AuthUser).id))]
      const [blocks, mutes, visible] = await Promise.all([
        db.block.findMany({
          where: { OR: [{ blockerId: actorId, blockedId: { in: viewerIds } }, { blockedId: actorId, blockerId: { in: viewerIds } }] },
          select: { blockerId: true, blockedId: true },
        }),
        opts.honorMutes ? db.mute.findMany({ where: { mutedId: actorId, muterId: { in: viewerIds } }, select: { muterId: true } }) : Promise.resolve([]),
        // A clip hidden by a takedown or hold stops receiving events at once.
        db.dareAttempt.count({ where: { id: attemptId, hiddenAt: null, dare: { hiddenAt: null } } }),
      ])
      if (visible === 0) return
      const excluded = new Set([...blocks.flatMap((b) => [b.blockerId, b.blockedId]), ...mutes.map((m) => m.muterId)])
      excluded.delete(actorId)
      for (const c of targets) if (!excluded.has((c.user as AuthUser).id)) this.send(c, event)
    } catch (err) {
      this.log.error({ err }, 'realtime publish failed')
    }
  }
}
