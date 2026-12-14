import { createHash, createHmac } from 'node:crypto'
import { importJWK, SignJWT } from 'jose'
import type { DirectUpload, ObjectInfo, ObjectStorage, Playback, PresignedRequest, VideoProvider } from './types.js'

const FETCH_TIMEOUT_MS = 10_000

export interface StreamConfig {
  accountId: string
  apiToken: string
  /** `customer-<code>.cloudflarestream.com` subdomain code. */
  customerCode: string
  /** Stream signing key id and its private JWK (JSON), used to mint playback tokens locally. */
  signingKeyId: string
  signingKeyJwk: string
}

/** Cloudflare Stream: direct creator uploads and locally signed playback tokens. */
export class CloudflareStream implements VideoProvider {
  constructor(private readonly cfg: StreamConfig) {}

  private get base() {
    return `https://api.cloudflare.com/client/v4/accounts/${this.cfg.accountId}/stream`
  }

  private async api(path: string, init: RequestInit) {
    const res = await fetch(`${this.base}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${this.cfg.apiToken}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    return res
  }

  async createDirectUpload(opts: { maxDurationSeconds: number; expiresAt: Date; meta: Record<string, string> }): Promise<DirectUpload> {
    const res = await this.api('/direct_upload', {
      method: 'POST',
      body: JSON.stringify({
        maxDurationSeconds: opts.maxDurationSeconds,
        expiry: opts.expiresAt.toISOString(),
        requireSignedURLs: true,
        meta: opts.meta,
      }),
    })
    if (!res.ok) throw new Error(`stream direct_upload failed: ${res.status}`)
    const json = (await res.json()) as { result?: { uid?: string; uploadURL?: string } }
    if (!json.result?.uid || !json.result.uploadURL) throw new Error('stream direct_upload: malformed response')
    return { uid: json.result.uid, uploadUrl: json.result.uploadURL }
  }

  async playback(uid: string, expiresAt: Date): Promise<Playback> {
    const key = await importJWK(JSON.parse(Buffer.from(this.cfg.signingKeyJwk, 'base64').toString('utf8')), 'RS256')
    const token = await new SignJWT({ sub: uid, kid: this.cfg.signingKeyId })
      .setProtectedHeader({ alg: 'RS256', kid: this.cfg.signingKeyId })
      .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
      .sign(key)
    const host = `https://customer-${this.cfg.customerCode}.cloudflarestream.com/${token}`
    return { hlsUrl: `${host}/manifest/video.m3u8`, thumbnailUrl: `${host}/thumbnails/thumbnail.jpg` }
  }

  async deleteVideo(uid: string): Promise<void> {
    const res = await this.api(`/${encodeURIComponent(uid)}`, { method: 'DELETE' })
    if (!res.ok && res.status !== 404) throw new Error(`stream delete failed: ${res.status}`)
  }
}

export interface R2Config {
  accountId: string
  accessKeyId: string
  secretAccessKey: string
  bucket: string
}

const hmac = (key: Buffer | string, data: string) => createHmac('sha256', key).update(data).digest()
const encode = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

/**
 * SigV4 query-string presigning for R2's S3 API (region `auto`). `signedHeaders` are signed, so a
 * presigned PUT only works with exactly the content type and length that were requested.
 */
export function presignR2Url(
  cfg: R2Config,
  opts: { method: string; key: string; expiresInSec: number; headers?: Record<string, string>; now?: Date },
): string {
  const now = opts.now ?? new Date()
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const day = amzDate.slice(0, 8)
  const host = `${cfg.accountId}.r2.cloudflarestorage.com`
  const path = `/${cfg.bucket}/${opts.key.split('/').map(encode).join('/')}`
  const headers: Record<string, string> = { host, ...Object.fromEntries(Object.entries(opts.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])) }
  const names = Object.keys(headers).sort()
  const scope = `${day}/auto/s3/aws4_request`
  const query: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${cfg.accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(opts.expiresInSec),
    'X-Amz-SignedHeaders': names.join(';'),
  }
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${encode(k)}=${encode(query[k] as string)}`)
    .join('&')
  const canonicalRequest = [
    opts.method,
    path,
    canonicalQuery,
    ...names.map((n) => `${n}:${String(headers[n]).trim()}`),
    '',
    names.join(';'),
    'UNSIGNED-PAYLOAD',
  ].join('\n')
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonicalRequest).digest('hex')].join('\n')
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${cfg.secretAccessKey}`, day), 'auto'), 's3'), 'aws4_request')
  const signature = createHmac('sha256', signingKey).update(toSign).digest('hex')
  return `https://${host}${path}?${canonicalQuery}&X-Amz-Signature=${signature}`
}

export class CloudflareR2 implements ObjectStorage {
  constructor(private readonly cfg: R2Config) {}

  async presignPut(opts: { key: string; contentType: string; contentLength: number; expiresInSec: number }): Promise<PresignedRequest> {
    const headers = { 'content-type': opts.contentType, 'content-length': String(opts.contentLength) }
    return { url: presignR2Url(this.cfg, { method: 'PUT', key: opts.key, expiresInSec: opts.expiresInSec, headers }), headers }
  }

  async presignGet(key: string, expiresInSec: number): Promise<string> {
    return presignR2Url(this.cfg, { method: 'GET', key, expiresInSec })
  }

  async head(key: string): Promise<ObjectInfo | null> {
    const res = await fetch(presignR2Url(this.cfg, { method: 'HEAD', key, expiresInSec: 60 }), {
      method: 'HEAD',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`r2 head failed: ${res.status}`)
    return { size: Number(res.headers.get('content-length') ?? 0), contentType: res.headers.get('content-type') }
  }

  async delete(key: string): Promise<void> {
    const res = await fetch(presignR2Url(this.cfg, { method: 'DELETE', key, expiresInSec: 60 }), {
      method: 'DELETE',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (!res.ok && res.status !== 404) throw new Error(`r2 delete failed: ${res.status}`)
  }
}
