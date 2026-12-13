/**
 * @jest-environment node
 */
import { getClientIp, rateLimitKey, rateLimit } from '@/lib/rate-limit'
import { readJsonBody } from '@/lib/http'
import { safeInternalPath } from '@/lib/safe-redirect'
import {
  sniffMimeType,
  contentMatchesMimeType,
  extensionForMimeType,
} from '@/lib/proof-files'
import { storageKeyFromUrl } from '@/lib/storage'

const h = (init: Record<string, string>) => new Headers(init)

describe('getClientIp', () => {
  const saved = { ...process.env }
  afterEach(() => {
    process.env = { ...saved }
  })

  it('defaults to one trusted proxy: right-most x-forwarded-for entry', () => {
    expect(getClientIp(h({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2, 9.9.9.9' }))).toBe('9.9.9.9')
  })

  it('cannot be rotated by spoofing the left-most entry', () => {
    const a = getClientIp(h({ 'x-forwarded-for': 'spoof-1, 9.9.9.9' }))
    const b = getClientIp(h({ 'x-forwarded-for': 'spoof-2, 9.9.9.9' }))
    expect(a).toBe(b)
  })

  it('TRUSTED_PROXY_HOPS=2 skips the inner proxy (CDN + load balancer)', () => {
    process.env.TRUSTED_PROXY_HOPS = '2'
    expect(getClientIp(h({ 'x-forwarded-for': 'spoof, 7.7.7.7, 10.0.0.1' }))).toBe('7.7.7.7')
  })

  it('TRUSTED_PROXY_HOPS=0 ignores forwarded headers (directly exposed)', () => {
    process.env.TRUSTED_PROXY_HOPS = '0'
    expect(getClientIp(h({ 'x-forwarded-for': '1.1.1.1' }))).toBe('anonymous')
  })

  it('ignores x-real-ip unless TRUST_X_REAL_IP=true', () => {
    const headers = h({ 'x-real-ip': '5.5.5.5', 'x-forwarded-for': '9.9.9.9' })
    expect(getClientIp(headers)).toBe('9.9.9.9')
    process.env.TRUST_X_REAL_IP = 'true'
    expect(getClientIp(headers)).toBe('5.5.5.5')
  })

  it('falls back to anonymous without headers', () => {
    expect(getClientIp(h({}))).toBe('anonymous')
  })
})

describe('safeInternalPath', () => {
  it.each(['/attempt/abc', '/', '/messages/x?y=1'])('allows %s', (p) => {
    expect(safeInternalPath(p)).toBe(p)
  })

  it.each(['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '', 42])(
    'rejects %p',
    (p) => {
      expect(safeInternalPath(p)).toBe('/')
    }
  )
})

describe('upload content sniffing', () => {
  const pad = (b: number[]) => Buffer.concat([Buffer.from(b), Buffer.alloc(16)])
  const png = pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const jpeg = pad([0xff, 0xd8, 0xff, 0xe0])
  const html = Buffer.from('<html><script>alert(1)</script></html>')
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(8)])

  it('identifies known formats', () => {
    expect(sniffMimeType(png)).toBe('image/png')
    expect(sniffMimeType(jpeg)).toBe('image/jpeg')
    expect(sniffMimeType(mp4)).toBe('video/mp4')
    expect(sniffMimeType(html)).toBeNull()
  })

  it('rejects content that does not match the declared type', () => {
    expect(contentMatchesMimeType(html, 'image/png')).toBe(false)
    expect(contentMatchesMimeType(png, 'image/jpeg')).toBe(false)
    expect(contentMatchesMimeType(png, 'image/png')).toBe(true)
    expect(contentMatchesMimeType(mp4, 'video/quicktime')).toBe(true)
  })

  it('derives the extension from the MIME type, not the file name', () => {
    expect(extensionForMimeType('image/png')).toBe('.png')
    expect(extensionForMimeType('video/quicktime')).toBe('.mov')
  })
})

describe('storageKeyFromUrl', () => {
  it('maps local upload URLs back to storage keys', () => {
    expect(storageKeyFromUrl('/uploads/u1/a1.png')).toBe('u1/a1.png')
    expect(storageKeyFromUrl('/uploads/avatars/u1.jpg')).toBe('avatars/u1.jpg')
  })

  it('returns null for empty or foreign URLs', () => {
    expect(storageKeyFromUrl(null)).toBeNull()
    expect(storageKeyFromUrl('https://evil.example/x.png')).toBeNull()
  })
})

describe('rateLimitKey', () => {
  it('namespaces by action and subject', () => {
    expect(rateLimitKey('upload-proof-user', 'u1')).not.toBe(rateLimitKey('upload-avatar-user', 'u1'))
    expect(rateLimitKey('upload-proof-user', 'u1')).not.toBe(rateLimitKey('upload-proof-user', 'u2'))
  })

  it('a subject cannot impersonate another action namespace', () => {
    expect(rateLimitKey('a', 'b:c')).not.toBe(rateLimitKey('a:b', 'c'))
  })

  it('different actions drain independent buckets', async () => {
    const login = rateLimitKey('t-login', '1.2.3.4')
    const refresh = rateLimitKey('t-refresh', '1.2.3.4')
    for (let i = 0; i < 3; i++) await rateLimit(login, 3, 60_000)
    expect((await rateLimit(login, 3, 60_000)).allowed).toBe(false)
    expect((await rateLimit(refresh, 3, 60_000)).allowed).toBe(true)
  })
})

describe('malformed input does not throw', () => {
  it('storageKeyFromUrl returns null for bad percent-encoding', () => {
    expect(() => storageKeyFromUrl('/uploads/%E0%A4%A')).not.toThrow()
    expect(storageKeyFromUrl('/uploads/%E0%A4%A')).toBeNull()
  })

  it('readJsonBody returns undefined for a malformed or empty body', async () => {
    const bad = new Request('http://x', { method: 'POST', body: '{not json' })
    await expect(readJsonBody(bad)).resolves.toBeUndefined()
    const empty = new Request('http://x', { method: 'POST' })
    await expect(readJsonBody(empty)).resolves.toBeUndefined()
    const ok = new Request('http://x', { method: 'POST', body: '{"a":1}' })
    await expect(readJsonBody(ok)).resolves.toEqual({ a: 1 })
  })
})
