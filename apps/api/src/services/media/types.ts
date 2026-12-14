/** Cloudflare Stream (video) and R2 (objects) sit behind these interfaces. Tests and local dev use the fakes. */

export interface DirectUpload {
  uid: string
  uploadUrl: string
}

export interface Playback {
  hlsUrl: string
  thumbnailUrl: string
}

export interface VideoProvider {
  /** One-time upload URL the client POSTs the video to. Stream rejects longer videos at `maxDurationSeconds`. */
  createDirectUpload(opts: { maxDurationSeconds: number; expiresAt: Date; meta: Record<string, string> }): Promise<DirectUpload>
  /** Short-lived signed playback URLs. */
  playback(uid: string, expiresAt: Date): Promise<Playback>
  deleteVideo(uid: string): Promise<void>
}

export interface PresignedRequest {
  url: string
  headers: Record<string, string>
}

export interface ObjectInfo {
  size: number
  contentType: string | null
}

export interface ObjectStorage {
  /** Presigned PUT. `contentType` and `contentLength` are signed, so the upload must match them exactly. */
  presignPut(opts: { key: string; contentType: string; contentLength: number; expiresInSec: number }): Promise<PresignedRequest>
  presignGet(key: string, expiresInSec: number): Promise<string>
  head(key: string): Promise<ObjectInfo | null>
  delete(key: string): Promise<void>
}

export interface Media {
  video: VideoProvider
  storage: ObjectStorage
}
