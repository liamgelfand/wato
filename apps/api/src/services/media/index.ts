import type { Env } from '../../config/env.js'
import { CloudflareR2, CloudflareStream } from './cloudflare.js'
import { FakeObjectStorage, FakeVideoProvider } from './fake.js'
import { LocalObjectStorage, LocalVideoProvider, localMediaConfig } from './local.js'
import type { Media } from './types.js'

export type { Media, ObjectStorage, VideoProvider } from './types.js'

/** `MEDIA_PROVIDER=fake` (in-memory, tests), `local` (files on disk served by this API) or `cloudflare` (Stream + R2). The env schema guarantees the Cloudflare values exist. */
export function createMedia(env: Env): Media {
  if (env.MEDIA_PROVIDER === 'fake') return { video: new FakeVideoProvider(), storage: new FakeObjectStorage() }
  if (env.MEDIA_PROVIDER === 'local') {
    const cfg = localMediaConfig(env)
    return { video: new LocalVideoProvider(cfg), storage: new LocalObjectStorage(cfg) }
  }
  const need = <T>(v: T | undefined, name: string): T => {
    if (v === undefined) throw new Error(`${name} is required when MEDIA_PROVIDER=cloudflare`)
    return v
  }
  return {
    video: new CloudflareStream({
      accountId: need(env.CLOUDFLARE_ACCOUNT_ID, 'CLOUDFLARE_ACCOUNT_ID'),
      apiToken: need(env.CLOUDFLARE_STREAM_API_TOKEN, 'CLOUDFLARE_STREAM_API_TOKEN'),
      customerCode: need(env.STREAM_CUSTOMER_CODE, 'STREAM_CUSTOMER_CODE'),
      signingKeyId: need(env.STREAM_SIGNING_KEY_ID, 'STREAM_SIGNING_KEY_ID'),
      signingKeyJwk: need(env.STREAM_SIGNING_KEY_JWK, 'STREAM_SIGNING_KEY_JWK'),
    }),
    storage: new CloudflareR2({
      accountId: need(env.CLOUDFLARE_ACCOUNT_ID, 'CLOUDFLARE_ACCOUNT_ID'),
      accessKeyId: need(env.R2_ACCESS_KEY_ID, 'R2_ACCESS_KEY_ID'),
      secretAccessKey: need(env.R2_SECRET_ACCESS_KEY, 'R2_SECRET_ACCESS_KEY'),
      bucket: need(env.R2_BUCKET, 'R2_BUCKET'),
    }),
  }
}
