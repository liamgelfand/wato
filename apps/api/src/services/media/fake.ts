import { randomBytes } from 'node:crypto'
import type { DirectUpload, ObjectInfo, ObjectStorage, Playback, PresignedRequest, VideoProvider } from './types.js'

/** In-memory Stream stand-in for tests and local development. No network. */
export class FakeVideoProvider implements VideoProvider {
  readonly uploads = new Map<string, { maxDurationSeconds: number; meta: Record<string, string> }>()
  readonly deleted: string[] = []

  async createDirectUpload(opts: { maxDurationSeconds: number; expiresAt: Date; meta: Record<string, string> }): Promise<DirectUpload> {
    const uid = randomBytes(12).toString('hex')
    this.uploads.set(uid, { maxDurationSeconds: opts.maxDurationSeconds, meta: opts.meta })
    return { uid, uploadUrl: `https://fake-stream.invalid/upload/${uid}` }
  }

  async playback(uid: string, expiresAt: Date): Promise<Playback> {
    const exp = Math.floor(expiresAt.getTime() / 1000)
    return {
      hlsUrl: `https://fake-stream.invalid/${uid}/manifest/video.m3u8?exp=${exp}`,
      thumbnailUrl: `https://fake-stream.invalid/${uid}/thumbnails/thumbnail.jpg?exp=${exp}`,
    }
  }

  async deleteVideo(uid: string): Promise<void> {
    this.deleted.push(uid)
    this.uploads.delete(uid)
  }
}

/** In-memory R2 stand-in. `put` simulates the client finishing a presigned upload. */
export class FakeObjectStorage implements ObjectStorage {
  readonly objects = new Map<string, ObjectInfo>()
  readonly presigned: { key: string; contentType: string; contentLength: number }[] = []

  async presignPut(opts: { key: string; contentType: string; contentLength: number; expiresInSec: number }): Promise<PresignedRequest> {
    this.presigned.push({ key: opts.key, contentType: opts.contentType, contentLength: opts.contentLength })
    return {
      url: `https://fake-r2.invalid/${opts.key}?expires=${opts.expiresInSec}`,
      headers: { 'content-type': opts.contentType, 'content-length': String(opts.contentLength) },
    }
  }

  async presignGet(key: string, expiresInSec: number): Promise<string> {
    return `https://fake-r2.invalid/${key}?expires=${expiresInSec}`
  }

  async head(key: string): Promise<ObjectInfo | null> {
    return this.objects.get(key) ?? null
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key)
  }

  put(key: string, info: ObjectInfo) {
    this.objects.set(key, info)
  }
}
