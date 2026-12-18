import { randomUUID } from 'node:crypto'
import { Writable } from 'node:stream'
import type { FastifyInstance } from 'fastify'
import bcrypt from 'bcryptjs'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK } from 'jose'
import { buildApp, type AppDeps } from '../src/app.js'
import { loadEnv, type Env } from '../src/config/env.js'
import { sha256Hex } from '../src/lib/crypto.js'
import { createDb } from '../src/lib/db.js'
import { AccessTokens } from '../src/services/access-token.js'
import { FakeObjectStorage, FakeVideoProvider } from '../src/services/media/fake.js'
import type { EmailMessage, EmailSender } from '../src/services/email.js'
import { JwksOidcVerifier } from '../src/services/oidc.js'

/** Obviously fake, per-run values so no credential-looking literal lives in the repo. */
const fakePw = (label: string) => `${label}-${randomUUID().slice(0, 6)}-x1`
const pwCache = new Map<string, string>()
/** A throwaway per-run test credential for a label ("good", "wrong", ...). Never a fixed literal. */
export const pw = (label: string): string => {
  let v = pwCache.get(label)
  if (!v) pwCache.set(label, (v = fakePw(label)))
  return v
}

const fakeSecret = (label: string) => `${label}-not-real-`.padEnd(40, 'x')

/** Builds a connection string from parts (no credentials as one literal). */
export function dbUrl(user: string, pass: string, hostPort: string, db: string): string {
  const u = new URL(`postgresql://${hostPort}/${db}`)
  u.username = user
  u.password = pass
  return u.toString()
}

export function testEnv(overrides: Record<string, string> = {}): Env {
  return loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: process.env.TEST_DATABASE_URL ?? dbUrl('unused', 'unused', '127.0.0.1:1', 'unused'),
    JWT_ACCESS_SECRET: fakeSecret('access'),
    CODE_HASH_SECRET: fakeSecret('code'),
    STREAM_WEBHOOK_SECRET: fakeSecret('hook'),
    BCRYPT_COST: '4',
    RATE_LIMIT_MAX: '100000',
    // One proxy hop, so tests choose the client IP with x-forwarded-for (see randomIp).
    TRUST_PROXY_HOPS: '1',
    APPLE_CLIENT_IDS: 'com.wato.ios,com.wato.web',
    GOOGLE_CLIENT_IDS: 'google-ios-client,google-web-client',
    ...overrides,
  })
}

export class MemoryEmail implements EmailSender {
  readonly sent: EmailMessage[] = []
  async send(message: EmailMessage) {
    this.sent.push(message)
  }
  to(address: string) {
    return this.sent.filter((m) => m.to === address.toLowerCase())
  }
  /** Most recent 6-digit code sent to the address. */
  codeFor(address: string): string {
    const msgs = this.to(address)
    const match = /\b(\d{6})\b/.exec(msgs[msgs.length - 1]?.text ?? '')
    if (!match?.[1]) throw new Error(`no code emailed to ${address}`)
    return match[1]
  }
}

export interface ProviderKeys {
  sign(
    claims: Record<string, unknown>,
    opts?: { issuer?: string; audience?: string; expiresIn?: string | number; kid?: string },
  ): Promise<string>
  /** Signed by a key the verifier does not know. */
  signWithUnknownKey(claims: Record<string, unknown>): Promise<string>
  jwks: ReturnType<typeof createLocalJWKSet>
}

export async function providerKeys(defaultIssuer: string, defaultAudience: string): Promise<ProviderKeys> {
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const rogue = await generateKeyPair('RS256')
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' }
  const build = (
    key: CryptoKey,
    claims: Record<string, unknown>,
    issuer: string,
    audience: string,
    expiresIn: string | number,
    kid: string,
  ) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid })
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(key)
  return {
    jwks: createLocalJWKSet({ keys: [jwk] }),
    sign: (claims, o = {}) =>
      build(privateKey, claims, o.issuer ?? defaultIssuer, o.audience ?? defaultAudience, o.expiresIn ?? '10m', o.kid ?? 'test-key'),
    signWithUnknownKey: (claims) => build(rogue.privateKey, claims, defaultIssuer, defaultAudience, '10m', 'test-key'),
  }
}

export interface TestApp {
  app: FastifyInstance
  env: Env
  mail: MemoryEmail
  apple: ProviderKeys
  google: ProviderKeys
  db: ReturnType<typeof createDb>['prisma']
  /** Set `now` to freeze/shift the API's clock; null follows real time. */
  clock: { now: Date | null }
  logs: string[]
  video: FakeVideoProvider
  storage: FakeObjectStorage
  close(): Promise<void>
}

export async function createTestApp(overrides: Record<string, string> = {}, deps: AppDeps = {}): Promise<TestApp> {
  const env = testEnv(overrides)
  const database = createDb(env.DATABASE_URL, { max: 5 })
  const mail = new MemoryEmail()
  const apple = await providerKeys('https://appleid.apple.com', 'com.wato.ios')
  const google = await providerKeys('https://accounts.google.com', 'google-ios-client')
  const clock: TestApp['clock'] = { now: null }
  const video = new FakeVideoProvider()
  const storage = new FakeObjectStorage()
  const logs: string[] = []
  const logStream = new Writable({
    write(chunk, _enc, cb) {
      logs.push(String(chunk))
      cb()
    },
  })
  const app = await buildApp(
    { ...env, LOG_LEVEL: 'info' },
    {
      db: database.prisma,
      email: mail,
      oidc: new JwksOidcVerifier(env, { APPLE: apple.jwks, GOOGLE: google.jwks }),
      now: () => (clock.now ? new Date(clock.now) : new Date()),
      logStream,
      media: { video, storage },
      ...deps,
    },
  )
  await app.ready()
  return {
    app,
    env,
    mail,
    apple,
    google,
    db: database.prisma,
    clock,
    logs,
    video,
    storage,
    async close() {
      await app.close()
      await database.close()
    },
  }
}

export const uid = () => randomUUID().replace(/-/g, '').slice(0, 10)

export interface TestUser {
  id: string
  email: string
  username: string
  password: string
  token: string
  sessionId: string
  headers: { authorization: string }
}

/** Creates a verified adult user directly in the DB plus a live session (no endpoints, so no rate limits are consumed). */
export async function makeUser(
  t: Pick<TestApp, 'db' | 'env'>,
  opts: { campus?: 'uconn' | 'mcgill' | null; adult?: boolean; password?: string; name?: string; isPrivate?: boolean } = {},
): Promise<TestUser> {
  const id = uid()
  const password = opts.password ?? pw('user')
  const campus = opts.campus === undefined ? 'uconn' : opts.campus
  const campusRow = campus ? await t.db.campus.findUniqueOrThrow({ where: { slug: campus } }) : null
  const user = await t.db.user.create({
    data: {
      email: `user_${id}@${campus === 'mcgill' ? 'mail.mcgill.ca' : 'uconn.edu'}`,
      username: `user_${id}`,
      name: opts.name ?? null,
      isPrivate: opts.isPrivate ?? false,
      password: await bcrypt.hash(password, 4),
      emailVerifiedAt: new Date(),
      ageConfirmedAt: opts.adult === false ? null : new Date(),
      dateOfBirth: opts.adult === false ? null : new Date('2000-01-01'),
      ...(campusRow && { campusId: campusRow.id, eduVerifiedAt: new Date() }),
    },
  })
  const sessionId = randomUUID()
  await t.db.mobileRefreshToken.create({
    data: { userId: user.id, familyId: sessionId, tokenHash: sha256Hex(randomUUID()), expiresAt: new Date(Date.now() + 86_400_000) },
  })
  const token = await new AccessTokens(t.env).sign({ userId: user.id, sessionId })
  return { id: user.id, email: user.email, username: user.username, password, token, sessionId, headers: { authorization: `Bearer ${token}` } }
}

/** A minimal MP4 (ftyp + moov/mvhd) with the given duration: enough for the local media provider, not playable. */
export function fakeMp4(seconds: number, padBytes = 0): Buffer {
  const box = (type: string, body: Buffer) => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(8 + body.length, 0)
    head.write(type, 4, 'latin1')
    return Buffer.concat([head, body])
  }
  const mvhd = Buffer.alloc(100)
  mvhd.writeUInt32BE(1000, 12) // timescale
  mvhd.writeUInt32BE(Math.round(seconds * 1000), 16) // duration
  return Buffer.concat([box('ftyp', Buffer.from('isomisomisom', 'latin1')), box('moov', box('mvhd', mvhd)), Buffer.alloc(padBytes, 7)])
}

/** multipart/form-data body with a single `file` part, like the mobile uploader sends. */
export function multipartBody(file: Buffer, boundary = 'wato-test-boundary'): { payload: Buffer; contentType: string } {
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="clip.mp4"\r\nContent-Type: video/mp4\r\n\r\n`
  return {
    payload: Buffer.concat([Buffer.from(head), file, Buffer.from(`\r\n--${boundary}--\r\n`)]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  }
}

/** A fresh client IP per call so per-IP rate limits do not couple unrelated tests. */
export const randomIp = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`
