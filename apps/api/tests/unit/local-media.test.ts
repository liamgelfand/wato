import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadEnv } from '../../src/config/env.js'
import { localMediaRoutes, parseRange } from '../../src/routes/local-media.js'
import { LocalObjectStorage, LocalVideoProvider, localMediaConfig, resolveInside, verifyLocal } from '../../src/services/media/local.js'
import { mp4DurationSec, multipartFile } from '../../src/services/media/mp4.js'
import { fakeMp4, multipartBody, testEnv } from '../helpers.js'

const root = mkdtempSync(path.join(tmpdir(), 'wato-local-media-'))
const video = fakeMp4(12.5, 1000)
let app: FastifyInstance
const cfg = { root, baseUrl: 'http://192.168.1.20:4000', secret: 'unit-test-secret-unit-test-secret' }

beforeAll(async () => {
  mkdirSync(path.join(root, 'videos'), { recursive: true })
  mkdirSync(path.join(root, 'thumbnails'), { recursive: true })
  writeFileSync(path.join(root, 'videos', 'clip-1.mp4'), video)
  writeFileSync(path.join(root, 'thumbnails', 'clip-1.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
  writeFileSync(path.join(root, 'secret.mp4'), 'not for you')
  app = Fastify()
  await app.register(localMediaRoutes, { ctx: { now: () => new Date() } as never, cfg })
  await app.ready()
})
afterAll(async () => {
  await app.close()
  rmSync(root, { recursive: true, force: true })
})

describe('path safety', () => {
  it('resolves only plain relative paths inside the base', () => {
    expect(resolveInside('/media', 'videos/a.mp4')).toBe(path.resolve('/media', 'videos', 'a.mp4'))
    for (const bad of ['../x.mp4', 'videos/../../x.mp4', '/etc/passwd', 'videos//a.mp4', 'a\\..\\b.mp4', 'C:/x.mp4', 'a\0.mp4', '', '.', 'videos/./a.mp4']) {
      expect(resolveInside('/media', bad), bad).toBeNull()
    }
  })

  it('answers 4xx to traversal attempts over HTTP, encoded or not', async () => {
    const attempts = [
      '/local-media/videos/../secret.mp4',
      '/local-media/videos/%2e%2e/secret.mp4',
      '/local-media/videos/..%2fsecret.mp4',
      '/local-media/videos/%2e%2e%2f%2e%2e%2fsecret.mp4',
      '/local-media/videos/..%5csecret.mp4',
      '/local-media/%2fetc%2fpasswd',
      '/local-media/secret.mp4',
      '/local-media/videos/clip-1.mp4%00.jpg',
      '/local-media/videos/clip-1.txt',
      '/local-media/videos',
    ]
    for (const url of attempts) {
      const res = await app.inject({ method: 'GET', url })
      expect(res.statusCode, url).toBeGreaterThanOrEqual(400)
      expect(res.statusCode, url).toBeLessThan(500)
      expect(res.body, url).not.toContain('not for you')
    }
  })

  it('refuses object keys that escape the objects directory', async () => {
    const storage = new LocalObjectStorage(cfg)
    await expect(storage.presignGet('../videos/clip-1.mp4')).rejects.toThrow()
    await expect(storage.presignPut({ key: '/abs.jpg', contentType: 'image/jpeg', contentLength: 1, expiresInSec: 60 })).rejects.toThrow()
    await expect(storage.head('seed/posters/none.jpg')).resolves.toBeNull()
  })
})

describe('serving files', () => {
  it('serves a whole file with its content type and advertises ranges', async () => {
    const res = await app.inject({ method: 'GET', url: '/local-media/videos/clip-1.mp4' })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('video/mp4')
    expect(res.headers['accept-ranges']).toBe('bytes')
    expect(res.rawPayload.length).toBe(video.length)
  })

  it('answers Range requests with 206 and Content-Range', async () => {
    const res = await app.inject({ method: 'GET', url: '/local-media/videos/clip-1.mp4', headers: { range: 'bytes=0-99' } })
    expect(res.statusCode).toBe(206)
    expect(res.headers['content-range']).toBe(`bytes 0-99/${video.length}`)
    expect(res.headers['content-length']).toBe('100')
    expect(res.rawPayload.equals(video.subarray(0, 100))).toBe(true)

    const open = await app.inject({ method: 'GET', url: '/local-media/videos/clip-1.mp4', headers: { range: 'bytes=200-' } })
    expect(open.statusCode).toBe(206)
    expect(open.headers['content-range']).toBe(`bytes 200-${video.length - 1}/${video.length}`)

    const tail = await app.inject({ method: 'GET', url: '/local-media/videos/clip-1.mp4', headers: { range: 'bytes=-10' } })
    expect(tail.rawPayload.equals(video.subarray(video.length - 10))).toBe(true)
  })

  it('answers unsatisfiable ranges with 416', async () => {
    const res = await app.inject({ method: 'GET', url: '/local-media/videos/clip-1.mp4', headers: { range: `bytes=${video.length}-` } })
    expect(res.statusCode).toBe(416)
    expect(res.headers['content-range']).toBe(`bytes */${video.length}`)
  })

  it('serves thumbnails as images and 404s for missing files', async () => {
    const res = await app.inject({ method: 'GET', url: '/local-media/thumbnails/clip-1.jpg' })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('image/jpeg')
    expect((await app.inject({ method: 'GET', url: '/local-media/videos/nope.mp4' })).statusCode).toBe(404)
  })

  it('parses range headers', () => {
    expect(parseRange(undefined, 100)).toBeNull()
    expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 })
    expect(parseRange('bytes=90-500', 100)).toEqual({ start: 90, end: 99 })
    expect(parseRange('bytes=-5', 100)).toEqual({ start: 95, end: 99 })
    for (const bad of ['bytes=100-', 'bytes=5-2', 'bytes=-', 'bytes=0-1,5-6', 'items=0-1']) expect(parseRange(bad, 100), bad).toBe('invalid')
  })
})

describe('provider', () => {
  it('builds playback URLs from the public base URL', async () => {
    const p = await new LocalVideoProvider(cfg).playback('seed-stream-a-b')
    expect(p).toEqual({
      hlsUrl: 'http://192.168.1.20:4000/local-media/videos/seed-stream-a-b.mp4',
      thumbnailUrl: 'http://192.168.1.20:4000/local-media/thumbnails/seed-stream-a-b.jpg',
    })
  })

  it('issues signed upload URLs that expire and cannot be reused for another uid', async () => {
    const exp = new Date(Date.now() + 60_000)
    const up = await new LocalVideoProvider(cfg).createDirectUpload({ maxDurationSeconds: 60, expiresAt: exp, meta: {} })
    const url = new URL(up.uploadUrl)
    const sig = url.searchParams.get('sig') ?? ''
    const expSec = Number(url.searchParams.get('exp'))
    expect(verifyLocal(cfg.secret, `upload:${up.uid}`, expSec, sig, new Date())).toBe(true)
    expect(verifyLocal(cfg.secret, 'upload:other', expSec, sig, new Date())).toBe(false)
    expect(verifyLocal(cfg.secret, `upload:${up.uid}`, expSec, sig, new Date(exp.getTime() + 5000))).toBe(false)
  })

  it('stores a presigned poster PUT and rejects tampering', async () => {
    const storage = new LocalObjectStorage(cfg)
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9])
    const signed = await storage.presignPut({ key: 'posters/u1/p.jpg', contentType: 'image/jpeg', contentLength: jpeg.length, expiresInSec: 60 })
    const url = signed.url.replace(cfg.baseUrl, '')
    const put = (u: string, body: Buffer, type = 'image/jpeg') => app.inject({ method: 'PUT', url: u, headers: { 'content-type': type }, payload: body })
    expect((await put(url, Buffer.from([1, 2]))).statusCode).toBe(400)
    expect((await put(url, jpeg, 'image/webp')).statusCode).toBe(401)
    expect((await put(url.replace('posters/u1/p.jpg', 'posters/u1/q.jpg'), jpeg)).statusCode).toBe(401)
    expect((await put(url, jpeg)).statusCode).toBe(200)
    expect(await storage.head('posters/u1/p.jpg')).toEqual({ size: jpeg.length, contentType: 'image/jpeg' })
    expect((await app.inject({ method: 'GET', url: '/local-media/objects/posters/u1/p.jpg' })).statusCode).toBe(200)
  })
})

describe('mp4 helpers', () => {
  it('reads the duration and rejects non-MP4 data', () => {
    expect(mp4DurationSec(video)).toBeCloseTo(12.5)
    expect(mp4DurationSec(Buffer.from('definitely not a video file'))).toBeNull()
  })

  it('extracts the file part of a multipart body', () => {
    const { payload, contentType } = multipartBody(video)
    expect(multipartFile(payload, contentType)?.equals(video)).toBe(true)
    expect(multipartFile(payload, 'multipart/form-data')).toBeNull()
  })
})

describe('environment', () => {
  it('rejects the local provider in production, like fake', () => {
    const prod = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://x@127.0.0.1:1/x',
      JWT_ACCESS_SECRET: 'a'.repeat(40),
      CODE_HASH_SECRET: 'b'.repeat(40),
      APPLE_CLIENT_IDS: 'com.wato.app',
      EMAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 'k',
      EMAIL_FROM: 'a@b.co',
    }
    expect(() => loadEnv({ ...prod, MEDIA_PROVIDER: 'local' })).toThrow(/local media is not allowed in production/)
    expect(() => loadEnv({ ...prod, MEDIA_PROVIDER: 'fake' })).toThrow(/fake media is not allowed in production/)
  })

  it('derives the public URL from PUBLIC_BASE_URL, falling back to localhost', () => {
    expect(localMediaConfig(testEnv({ MEDIA_PROVIDER: 'local', PUBLIC_BASE_URL: 'http://192.168.1.20:4000/' })).baseUrl).toBe('http://192.168.1.20:4000')
    expect(localMediaConfig(testEnv({ MEDIA_PROVIDER: 'local', PORT: '4100' })).baseUrl).toBe('http://localhost:4100')
  })
})
