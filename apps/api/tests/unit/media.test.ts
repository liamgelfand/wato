import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { presignR2Url } from '../../src/services/media/cloudflare.js'
import { FakeObjectStorage, FakeVideoProvider } from '../../src/services/media/fake.js'
import { signWebhook, verifyWebhook } from '../../src/services/media/webhook.js'

const secret = `hook-${randomUUID()}`
const now = new Date('2026-12-14T12:00:00Z')
const t = Math.floor(now.getTime() / 1000)
const body = JSON.stringify({ uid: 'abc', readyToStream: true })

describe('stream webhook signature', () => {
  it('accepts a correct signature', () => {
    expect(verifyWebhook({ secret, header: signWebhook(secret, body, t), rawBody: body, now })).toBe(true)
  })

  it('rejects tampered bodies, wrong secrets, missing and malformed headers', () => {
    const header = signWebhook(secret, body, t)
    expect(verifyWebhook({ secret, header, rawBody: `${body} `, now })).toBe(false)
    expect(verifyWebhook({ secret: `${secret}x`, header, rawBody: body, now })).toBe(false)
    expect(verifyWebhook({ secret, header: undefined, rawBody: body, now })).toBe(false)
    expect(verifyWebhook({ secret, header: 'garbage', rawBody: body, now })).toBe(false)
    expect(verifyWebhook({ secret, header: `time=${t}`, rawBody: body, now })).toBe(false)
  })

  it('rejects replays outside the tolerance window', () => {
    expect(verifyWebhook({ secret, header: signWebhook(secret, body, t - 301), rawBody: body, now })).toBe(false)
    expect(verifyWebhook({ secret, header: signWebhook(secret, body, t - 299), rawBody: body, now })).toBe(true)
  })
})

describe('R2 presigning', () => {
  const cfg = { accountId: 'acct', accessKeyId: 'key-id', secretAccessKey: randomUUID(), bucket: 'bkt' }

  it('signs the content headers and is deterministic', () => {
    const opts = {
      method: 'PUT',
      key: 'posters/u1/a b.jpg',
      expiresInSec: 900,
      headers: { 'content-type': 'image/jpeg', 'content-length': '10' },
      now,
    }
    const url = presignR2Url(cfg, opts)
    expect(url).toBe(presignR2Url(cfg, opts))
    const u = new URL(url)
    expect(u.host).toBe('acct.r2.cloudflarestorage.com')
    expect(u.pathname).toBe('/bkt/posters/u1/a%20b.jpg')
    expect(u.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host')
    expect(u.searchParams.get('X-Amz-Expires')).toBe('900')
    expect(u.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/)
    expect(presignR2Url(cfg, { ...opts, headers: { ...opts.headers, 'content-length': '11' } })).not.toBe(url)
  })
})

describe('fakes', () => {
  it('video fake issues unique uids and records deletes', async () => {
    const v = new FakeVideoProvider()
    const a = await v.createDirectUpload({ maxDurationSeconds: 60, expiresAt: now, meta: {} })
    const b = await v.createDirectUpload({ maxDurationSeconds: 60, expiresAt: now, meta: {} })
    expect(a.uid).not.toBe(b.uid)
    await v.deleteVideo(a.uid)
    expect(v.deleted).toEqual([a.uid])
  })

  it('storage fake heads what was put', async () => {
    const s = new FakeObjectStorage()
    expect(await s.head('k')).toBeNull()
    s.put('k', { size: 5, contentType: 'image/jpeg' })
    expect(await s.head('k')).toEqual({ size: 5, contentType: 'image/jpeg' })
  })
})
