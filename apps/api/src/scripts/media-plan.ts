import { promises as fs } from 'node:fs'
import path from 'node:path'
import { DARES } from './demo-data.js'

/** Which media files seed:demo's clips point at, derived from demo-data.ts so the two cannot drift. */

export interface AttemptKey {
  dare: string
  user: string
}

/** Every (dare, user) attempt seed:demo creates a clip for. */
export function seededAttempts(): AttemptKey[] {
  return DARES.flatMap((d) => (d.attempts ?? []).map((a) => ({ dare: d.key, user: a.u })))
}

export interface MediaFiles {
  video: string
  thumb: string
  poster: string
}

/** Same uid and poster key seed-demo writes; the local provider serves them from these paths. */
export function mediaFiles(root: string, { dare, user }: AttemptKey): MediaFiles {
  const uid = `seed-stream-${dare}-${user}`
  return {
    video: path.join(root, 'videos', `${uid}.mp4`),
    thumb: path.join(root, 'thumbnails', `${uid}.jpg`),
    poster: path.join(root, 'objects', 'seed', 'posters', `${dare}-${user}.jpg`),
  }
}

/** Stock clip standing in for a dare that has no clip of its own (closest in subject). */
export const STOCK_FALLBACK: Record<string, AttemptKey> = {
  'trend-lipsync': { dare: 'critics-custom', user: 'gia' },
  'trend-sock': { dare: 'hoop', user: 'avery' },
  'trend-tour': { dare: 'towers-hallway', user: 'blake' },
}

const isFile = (file: string) => fs.stat(file).then((s) => s.isFile() && s.size > 0, () => false)

/** Missing media files for every seeded attempt, as paths relative to the media root. */
export async function findMissingMedia(root: string, attempts: AttemptKey[] = seededAttempts()): Promise<string[]> {
  const missing: string[] = []
  for (const a of attempts) {
    for (const file of Object.values(mediaFiles(root, a))) {
      if (!(await isFile(file))) missing.push(path.relative(root, file).split(path.sep).join('/'))
    }
  }
  return missing
}

/**
 * Where an attempt without media of its own should borrow it from: another attempt of the same dare that has media,
 * else the dare's STOCK_FALLBACK, else null. `hasMedia` says whether an attempt has all three files.
 */
export async function pickDonor(target: AttemptKey, attempts: AttemptKey[], hasMedia: (a: AttemptKey) => Promise<boolean>): Promise<AttemptKey | null> {
  for (const a of attempts) {
    if (a.dare === target.dare && a.user !== target.user && (await hasMedia(a))) return a
  }
  const fallback = STOCK_FALLBACK[target.dare]
  return fallback && (await hasMedia(fallback)) ? fallback : null
}
