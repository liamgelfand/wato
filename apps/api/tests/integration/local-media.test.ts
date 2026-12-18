import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createTestApp, fakeMp4, makeUser, multipartBody, type TestApp, type TestUser } from '../helpers.js'

const root = mkdtempSync(path.join(tmpdir(), 'wato-local-media-it-'))
const ORIGIN = 'http://media.test:4000'
let t: TestApp

beforeAll(async () => {
  // `media: undefined` makes the app build the real local provider from the env instead of the test fakes.
  t = await createTestApp({ MEDIA_PROVIDER: 'local', LOCAL_MEDIA_DIR: root, PUBLIC_BASE_URL: ORIGIN }, { media: undefined })
})
afterAll(async () => {
  await t.close()
  rmSync(root, { recursive: true, force: true })
})

const call = (user: TestUser, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  t.app.inject({ method, url, headers: user.headers, ...(payload !== undefined && { payload: payload as object }) })

const local = (url: string) => url.replace(ORIGIN, '')

async function startAttempt() {
  const giver = await makeUser(t)
  const player = await makeUser(t)
  await t.db.friendship.create({ data: { requesterId: giver.id, addresseeId: player.id, status: 'ACCEPTED' } })
  const dare = await call(giver, 'POST', '/dares', {
    target: { type: 'USER', userId: player.id },
    title: 'Sing the menu',
    description: 'Sing a dining hall menu like an opera star.',
    category: 'FUNNY',
  })
  expect(dare.statusCode, dare.body).toBe(201)
  const res = await call(player, 'POST', `/dares/${dare.json().id}/attempts`, { poster: { contentType: 'image/jpeg', bytes: 4 } })
  expect(res.statusCode, res.body).toBe(201)
  return {
    player,
    started: res.json() as {
      attempt: { id: string }
      upload: { video: { url: string }; poster: { url: string; headers: Record<string, string> } }
    },
  }
}

describe('MEDIA_PROVIDER=local upload pipeline', () => {
  it('stores the upload and the clip becomes READY with playable, range-capable URLs', async () => {
    const { player, started } = await startAttempt()
    expect(started.upload.video.url.startsWith(`${ORIGIN}/local-media/upload/`)).toBe(true)

    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9])
    const poster = await t.app.inject({ method: 'PUT', url: local(started.upload.poster.url), headers: { 'content-type': 'image/jpeg' }, payload: jpeg })
    expect(poster.statusCode).toBe(200)

    const video = fakeMp4(20, 5000)
    const { payload, contentType } = multipartBody(video)
    const up = await t.app.inject({ method: 'POST', url: local(started.upload.video.url), headers: { 'content-type': contentType }, payload })
    expect(up.statusCode, up.body).toBe(200)

    const uploaded = await call(player, 'POST', `/attempts/${started.attempt.id}/uploaded`)
    expect(uploaded.statusCode, uploaded.body).toBe(200)

    await vi.waitFor(
      async () => {
        const row = await t.db.clip.findUniqueOrThrow({ where: { attemptId: started.attempt.id } })
        expect(row.status).toBe('READY')
      },
      { timeout: 8000, interval: 200 },
    )

    const done = (await call(player, 'GET', `/attempts/${started.attempt.id}`)).json()
    expect(done).toMatchObject({ status: 'CONFIRMED', clip: { status: 'READY', durationSec: 20 } })
    expect(done.clip.playback.hlsUrl).toMatch(new RegExp(`^${ORIGIN}/local-media/videos/[0-9a-f]+\\.mp4$`))

    const ranged = await t.app.inject({ method: 'GET', url: local(done.clip.playback.hlsUrl), headers: { range: 'bytes=0-9' } })
    expect(ranged.statusCode).toBe(206)
    expect(ranged.headers['content-range']).toBe(`bytes 0-9/${video.length}`)
    expect(ranged.headers['content-type']).toBe('video/mp4')

    const img = await t.app.inject({ method: 'GET', url: local(done.clip.playback.posterUrl) })
    expect(img.statusCode).toBe(200)
    expect(img.headers['content-type']).toBe('image/jpeg')
  })

  it('rejects uploads longer than CLIP_MAX_SECONDS and removes the file', async () => {
    const { player, started } = await startAttempt()
    const { payload, contentType } = multipartBody(fakeMp4(120))
    const up = await t.app.inject({ method: 'POST', url: local(started.upload.video.url), headers: { 'content-type': contentType }, payload })
    expect(up.statusCode).toBe(200)
    await call(player, 'POST', `/attempts/${started.attempt.id}/uploaded`)

    const uid = new URL(started.upload.video.url).pathname.split('/').pop() as string
    await vi.waitFor(
      async () => {
        const row = await t.db.clip.findUniqueOrThrow({ where: { attemptId: started.attempt.id } })
        expect(row).toMatchObject({ status: 'REJECTED', failureCode: 'CLIP_TOO_LONG' })
      },
      { timeout: 8000, interval: 200 },
    )
    expect(existsSync(path.join(root, 'videos', `${uid}.mp4`))).toBe(false)
  })

  it('refuses bad signatures, non-MP4 bodies and second uploads', async () => {
    const { started } = await startAttempt()
    const url = local(started.upload.video.url)
    const { payload, contentType } = multipartBody(fakeMp4(5))
    const send = (u: string, body: Buffer, type: string) => t.app.inject({ method: 'POST', url: u, headers: { 'content-type': type }, payload: body })

    expect((await send(url.replace(/sig=[0-9a-f]+/, 'sig=00'), payload, contentType)).statusCode).toBe(401)
    expect((await send(url, Buffer.from('plain text, not a video'), 'application/octet-stream')).statusCode).toBe(400)
    expect((await send(url, payload, contentType)).statusCode).toBe(200)
    // Once processing has started, the slot is closed.
    await t.db.clip.updateMany({ where: { attemptId: started.attempt.id }, data: { status: 'PROCESSING' } })
    expect((await send(url, payload, contentType)).statusCode).toBe(409)
  })
})
