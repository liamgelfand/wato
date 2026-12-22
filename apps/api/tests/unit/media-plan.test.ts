import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DARES } from '../../src/scripts/demo-data.js'
import { STOCK_FALLBACK, findMissingMedia, mediaFiles, pickDonor, seededAttempts } from '../../src/scripts/media-plan.js'

describe('seed media plan', () => {
  it('covers every attempt in demo-data', () => {
    expect(seededAttempts()).toHaveLength(DARES.reduce((n, d) => n + (d.attempts ?? []).length, 0))
  })

  it('lists every file missing, then none once present', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'media-plan-'))
    try {
      const attempts = [{ dare: 'a', user: 'x' }, { dare: 'a', user: 'y' }]
      expect(await findMissingMedia(root, attempts)).toHaveLength(6)
      for (const f of Object.values(mediaFiles(root, attempts[0]!))) {
        await fs.mkdir(path.dirname(f), { recursive: true })
        await fs.writeFile(f, 'x')
      }
      const missing = await findMissingMedia(root, attempts)
      expect(missing).toEqual(['videos/seed-stream-a-y.mp4', 'thumbnails/seed-stream-a-y.jpg', 'objects/seed/posters/a-y.jpg'])
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })

  it('borrows from the same dare first, then the stock fallback, so every attempt can get media', async () => {
    const attempts = seededAttempts()
    const have = new Set(['bottle-flip/finn', 'hoop/avery', 'critics-custom/gia', 'towers-hallway/blake'])
    const hasMedia = async (a: { dare: string; user: string }) => have.has(`${a.dare}/${a.user}`)
    expect(await pickDonor({ dare: 'bottle-flip', user: 'ivy' }, attempts, hasMedia)).toEqual({ dare: 'bottle-flip', user: 'finn' })
    for (const a of attempts.filter((x) => x.dare in STOCK_FALLBACK)) expect(await pickDonor(a, attempts, hasMedia)).toEqual(STOCK_FALLBACK[a.dare])
    for (const dare of Object.keys(STOCK_FALLBACK)) expect(DARES.some((d) => d.key === dare)).toBe(true)
  })
})
