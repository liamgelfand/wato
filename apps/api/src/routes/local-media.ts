import { createReadStream, promises as fs } from 'node:fs'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { AppError, badRequest, notFound, unauthorized } from '../lib/errors.js'
import type { AppContext } from '../lib/router.js'
import {
  isSafeUid,
  LOCAL_AREAS,
  LOCAL_MEDIA_PREFIX,
  LOCAL_UPLOAD_MAX_BYTES,
  localContentType,
  resolveInside,
  verifyLocal,
  type LocalMediaConfig,
} from '../services/media/local.js'
import { mp4DurationSec, multipartFile } from '../services/media/mp4.js'
import { applyVideoEvent } from '../services/video-events.js'

const POSTER_PUT_MAX_BYTES = 1024 * 1024

export type ByteRange = { start: number; end: number }

/** Parses a single-range `Range` header against a file size. null = no header, 'invalid' = unsatisfiable or malformed. */
export function parseRange(header: string | undefined, size: number): ByteRange | 'invalid' | null {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (m[1] === '' && m[2] === '')) return 'invalid'
  if (m[1] === '') {
    const n = Number(m[2])
    if (n === 0 || size === 0) return 'invalid'
    return { start: Math.max(0, size - n), end: size - 1 }
  }
  const start = Number(m[1])
  const end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  if (start >= size || end < start) return 'invalid'
  return { start, end }
}

interface Opts {
  ctx: AppContext
  cfg: LocalMediaConfig
  /** How often an upload checks whether the app confirmed it (POST /attempts/:id/uploaded) before the clip is marked READY. */
  pollMs?: number
  timeoutMs?: number
}

/**
 * Serves `MEDIA_PROVIDER=local` files and accepts its direct uploads. Development only: the env schema rejects
 * the provider in production, so these routes never exist there.
 */
export async function localMediaRoutes(app: FastifyInstance, { ctx, cfg, pollMs = 500, timeoutMs = 60_000 }: Opts) {
  let closing = false
  app.addHook('onClose', async () => {
    closing = true
  })

  // Uploads arrive as multipart (the mobile uploader, like Stream) or as a raw body; posters as the image bytes.
  app.addContentTypeParser(
    /^(multipart\/form-data|video\/|image\/|application\/octet-stream)/,
    { parseAs: 'buffer', bodyLimit: LOCAL_UPLOAD_MAX_BYTES },
    (_req, body, done) => {
      done(null, body)
    },
  )

  // A player issues many small range requests; the global per-IP limiter would throttle playback.
  const open = { rateLimit: false }

  app.get(`${LOCAL_MEDIA_PREFIX}/*`, { config: open }, async (req, reply) => {
    const rel = decodeRel((req.params as Record<string, string>)['*'])
    const area = rel?.split('/')[0]
    const file = rel && LOCAL_AREAS.includes(area as never) ? resolveInside(cfg.root, rel) : null
    const type = file ? localContentType(file) : null
    if (!file || !type) throw notFound()
    const stat = await fs.stat(file).catch(() => null)
    if (!stat?.isFile()) throw notFound()

    void reply.header('accept-ranges', 'bytes').header('content-type', type)
    const range = parseRange(req.headers.range, stat.size)
    if (range === 'invalid') return reply.code(416).header('content-range', `bytes */${stat.size}`).send()
    if (!range) return reply.header('content-length', stat.size).send(createReadStream(file))
    return reply
      .code(206)
      .header('content-range', `bytes ${range.start}-${range.end}/${stat.size}`)
      .header('content-length', range.end - range.start + 1)
      .send(createReadStream(file, { start: range.start, end: range.end }))
  })

  // Presigned poster upload (what ObjectStorage.presignPut hands out).
  app.put(`${LOCAL_MEDIA_PREFIX}/objects/*`, { config: open, bodyLimit: POSTER_PUT_MAX_BYTES }, async (req, reply) => {
    const key = decodeRel((req.params as Record<string, string>)['*'])
    const file = key ? resolveInside(path.join(cfg.root, 'objects'), key) : null
    if (!key || !file || !localContentType(file)) throw notFound()
    const q = req.query as Record<string, string | undefined>
    const type = String(req.headers['content-type'] ?? '')
    const len = Number(q.len)
    if (!verifyLocal(cfg.secret, `put:${key}:${type}:${len}`, Number(q.exp), q.sig ?? '', ctx.now())) {
      throw unauthorized('INVALID_SIGNATURE', 'Invalid or expired upload URL')
    }
    const body = req.body
    if (!Buffer.isBuffer(body) || body.length !== len) throw badRequest('LENGTH_MISMATCH', 'Body does not match the signed length')
    await writeFileAtomic(file, body)
    return reply.code(200).send()
  })

  // Direct upload target (what VideoProvider.createDirectUpload hands out). The URL is only issued by POST /dares/:id/attempts.
  app.post(`${LOCAL_MEDIA_PREFIX}/upload/:uid`, { config: open, bodyLimit: LOCAL_UPLOAD_MAX_BYTES }, async (req, reply) => {
    const { uid } = req.params as { uid: string }
    const q = req.query as Record<string, string | undefined>
    if (!isSafeUid(uid) || !verifyLocal(cfg.secret, `upload:${uid}`, Number(q.exp), q.sig ?? '', ctx.now())) {
      throw unauthorized('INVALID_SIGNATURE', 'Invalid or expired upload URL')
    }
    const clip = await ctx.db.clip.findUnique({ where: { streamUid: uid }, select: { status: true } })
    if (!clip) throw notFound()
    if (clip.status !== 'AWAITING_UPLOAD') throw new AppError(409, 'UPLOAD_CLOSED', 'This upload slot was already used')

    const type = String(req.headers['content-type'] ?? '')
    const body = req.body
    if (!Buffer.isBuffer(body)) throw badRequest('UNSUPPORTED_MEDIA', 'Send the video as multipart/form-data with a "file" field')
    const video = type.startsWith('multipart/form-data') ? multipartFile(body, type) : body
    if (!video || video.length === 0) throw badRequest('MISSING_FILE', 'No "file" part in the upload')
    const duration = mp4DurationSec(video)
    if (duration === null) throw badRequest('UNREADABLE_VIDEO', 'Only MP4 videos are accepted locally')

    await writeFileAtomic(path.join(cfg.root, 'videos', `${uid}.mp4`), video)
    void finishUpload(uid, duration).catch((err: unknown) => req.log.warn({ err }, 'local upload processing failed'))
    return reply.code(200).send({ success: true })
  })

  /**
   * Stands in for Stream's "ready" webhook: waits until the app confirmed the upload (so the poster is attached
   * first, as real processing time would allow), then runs the same applyVideoEvent as the webhook route.
   * That is where CLIP_MAX_SECONDS is enforced.
   */
  async function finishUpload(uid: string, duration: number) {
    const deadline = Date.now() + timeoutMs
    while (!closing && Date.now() < deadline) {
      const clip = await ctx.db.clip.findUnique({ where: { streamUid: uid }, select: { status: true } })
      if (!clip || clip.status !== 'AWAITING_UPLOAD') break
      await new Promise((r) => setTimeout(r, pollMs))
    }
    if (closing) return
    await applyVideoEvent(ctx, { uid, readyToStream: true, duration, status: { state: 'ready' } })
  }
}

function decodeRel(raw: string | undefined): string | null {
  if (!raw) return null
  try {
    return decodeURIComponent(raw)
  } catch {
    return null
  }
}

async function writeFileAtomic(file: string, data: Buffer) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, data)
  await fs.rename(tmp, file)
}
