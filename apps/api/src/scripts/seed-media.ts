import { promises as fs } from 'node:fs'
import path from 'node:path'
import { assertNotProduction } from './demo-data.js'
import { resolveMediaRoot } from '../services/media/local.js'
import { mp4DurationSec } from '../services/media/mp4.js'

/**
 * Downloads the stock clips listed in media-manifest.json into the git-ignored local media directory, under the
 * stream uids and poster keys seed:demo uses. Skips files already present, so reruns are cheap. No ffmpeg needed:
 * Mixkit provides the poster images too.
 */

interface ManifestClip {
  dare: string
  user: string
  sourcePage: string
  videoUrl: string
  thumbnailUrl: string
  fit: 'good' | 'loose'
}

assertNotProduction()
const root = resolveMediaRoot(process.env.LOCAL_MEDIA_DIR)
const manifest = JSON.parse(await fs.readFile(new URL('./media-manifest.json', import.meta.url), 'utf8')) as { clips: ManifestClip[] }

async function download(url: string): Promise<Buffer> {
  const res = await fetch(url, { headers: { 'user-agent': 'wato-seed-media/1.0' }, signal: AbortSignal.timeout(60_000) })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
  return Buffer.from(await res.arrayBuffer())
}

async function put(file: string, data: Buffer) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(`${file}.tmp`, data)
  await fs.rename(`${file}.tmp`, file)
}

const exists = (file: string) => fs.stat(file).then((s) => s.isFile() && s.size > 0, () => false)

let failed = 0
for (const clip of manifest.clips) {
  const label = `${clip.dare}/${clip.user}`
  const uid = `seed-stream-${clip.dare}-${clip.user}`
  const video = path.join(root, 'videos', `${uid}.mp4`)
  const thumb = path.join(root, 'thumbnails', `${uid}.jpg`)
  const poster = path.join(root, 'objects', 'seed', 'posters', `${clip.dare}-${clip.user}.jpg`)
  try {
    if (!(await exists(video))) {
      const data = await download(clip.videoUrl)
      if (mp4DurationSec(data) === null) throw new Error('download is not a readable MP4')
      await put(video, data)
    }
    if (!(await exists(thumb)) || !(await exists(poster))) {
      const image = await download(clip.thumbnailUrl)
      await put(thumb, image)
      await put(poster, image)
    }
    console.log(`ok   ${label} (${clip.fit} match)`)
  } catch (err) {
    failed++
    console.error(`FAIL ${label}: ${err instanceof Error ? err.message : String(err)} (${clip.sourcePage})`)
  }
}
console.log(`media directory: ${root}`)
if (failed > 0) {
  console.error(`${failed} clip(s) failed to download; seed:demo still works, those clips just have no file.`)
  process.exitCode = 1
}
