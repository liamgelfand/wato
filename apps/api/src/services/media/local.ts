import { createHmac, randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Env } from '../../config/env.js'
import { safeEqual } from '../../lib/crypto.js'
import type { DirectUpload, ObjectInfo, ObjectStorage, Playback, PresignedRequest, VideoProvider } from './types.js'

/**
 * Files on disk for local development (`MEDIA_PROVIDER=local`). The API serves them itself under LOCAL_MEDIA_PREFIX.
 * Layout under the media root: videos/<uid>.mp4, thumbnails/<uid>.jpg and objects/<key> (posters).
 * Playback is the plain MP4 (the mobile player accepts any URL; the field is only named `hlsUrl`).
 */

export const LOCAL_MEDIA_PREFIX = '/local-media'
/** Largest video the upload route buffers. */
export const LOCAL_UPLOAD_MAX_BYTES = 200 * 1024 * 1024
export const LOCAL_AREAS = ['videos', 'thumbnails', 'objects'] as const
export type LocalArea = (typeof LOCAL_AREAS)[number]

const CONTENT_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}
export const localContentType = (file: string): string | null => CONTENT_TYPES[path.extname(file).toLowerCase()] ?? null

export interface LocalMediaConfig {
  root: string
  baseUrl: string
  secret: string
}

const DEFAULT_ROOT = fileURLToPath(new URL('../../../.local-media', import.meta.url))

export const resolveMediaRoot = (dir?: string) => path.resolve(dir || DEFAULT_ROOT)

export function localMediaConfig(env: Env): LocalMediaConfig {
  return {
    root: resolveMediaRoot(env.LOCAL_MEDIA_DIR),
    baseUrl: (env.PUBLIC_BASE_URL ?? `http://localhost:${env.PORT}`).replace(/\/+$/, ''),
    secret: env.JWT_ACCESS_SECRET,
  }
}

/** Maps a client-supplied relative path to a file inside `base`, or null if it could escape or is malformed. */
export function resolveInside(base: string, rel: string): string | null {
  if (!rel || rel.includes('\0') || rel.includes('\\') || rel.includes(':') || rel.startsWith('/')) return null
  const parts = rel.split('/')
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return null
  const root = path.resolve(base)
  const full = path.resolve(root, ...parts)
  return full.startsWith(root + path.sep) ? full : null
}

/** Video uids are used as file names, so only a safe alphabet is accepted. */
export const isSafeUid = (uid: string) => /^[\w-]{1,128}$/.test(uid)

/** HMAC over a scope string; makes upload and poster-PUT URLs capabilities that expire. */
export function signLocal(secret: string, scope: string, expSec: number): string {
  return createHmac('sha256', secret).update(`local-media:${scope}:${expSec}`).digest('hex')
}

export function verifyLocal(secret: string, scope: string, expSec: number, sig: string, now: Date): boolean {
  if (!Number.isInteger(expSec) || expSec * 1000 < now.getTime()) return false
  return safeEqual(sig, signLocal(secret, scope, expSec))
}

const encodeKey = (key: string) => key.split('/').map(encodeURIComponent).join('/')

export class LocalVideoProvider implements VideoProvider {
  constructor(private readonly cfg: LocalMediaConfig) {}

  async createDirectUpload(opts: { maxDurationSeconds: number; expiresAt: Date; meta: Record<string, string> }): Promise<DirectUpload> {
    const uid = randomBytes(12).toString('hex')
    const exp = Math.floor(opts.expiresAt.getTime() / 1000)
    const sig = signLocal(this.cfg.secret, `upload:${uid}`, exp)
    return { uid, uploadUrl: `${this.cfg.baseUrl}${LOCAL_MEDIA_PREFIX}/upload/${uid}?exp=${exp}&sig=${sig}` }
  }

  async playback(uid: string): Promise<Playback> {
    const base = `${this.cfg.baseUrl}${LOCAL_MEDIA_PREFIX}`
    return { hlsUrl: `${base}/videos/${encodeURIComponent(uid)}.mp4`, thumbnailUrl: `${base}/thumbnails/${encodeURIComponent(uid)}.jpg` }
  }

  async deleteVideo(uid: string): Promise<void> {
    if (!isSafeUid(uid)) return
    await fs.rm(path.join(this.cfg.root, 'videos', `${uid}.mp4`), { force: true })
    await fs.rm(path.join(this.cfg.root, 'thumbnails', `${uid}.jpg`), { force: true })
  }
}

export class LocalObjectStorage implements ObjectStorage {
  constructor(private readonly cfg: LocalMediaConfig) {}

  private file(key: string): string {
    const file = resolveInside(path.join(this.cfg.root, 'objects'), key)
    if (!file) throw new Error('Invalid object key')
    return file
  }

  async presignPut(opts: { key: string; contentType: string; contentLength: number; expiresInSec: number }): Promise<PresignedRequest> {
    this.file(opts.key)
    const exp = Math.floor(Date.now() / 1000) + opts.expiresInSec
    const sig = signLocal(this.cfg.secret, `put:${opts.key}:${opts.contentType}:${opts.contentLength}`, exp)
    return {
      url: `${this.cfg.baseUrl}${LOCAL_MEDIA_PREFIX}/objects/${encodeKey(opts.key)}?exp=${exp}&len=${opts.contentLength}&sig=${sig}`,
      headers: { 'content-type': opts.contentType, 'content-length': String(opts.contentLength) },
    }
  }

  async presignGet(key: string): Promise<string> {
    this.file(key)
    return `${this.cfg.baseUrl}${LOCAL_MEDIA_PREFIX}/objects/${encodeKey(key)}`
  }

  async head(key: string): Promise<ObjectInfo | null> {
    const file = this.file(key)
    const stat = await fs.stat(file).catch(() => null)
    return stat?.isFile() ? { size: stat.size, contentType: localContentType(file) } : null
  }

  async delete(key: string): Promise<void> {
    await fs.rm(this.file(key), { force: true })
  }
}
