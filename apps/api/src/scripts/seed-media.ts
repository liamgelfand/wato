import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { assertNotProduction } from './demo-data.js'
import { findMissingMedia, mediaFiles, pickDonor, seededAttempts } from './media-plan.js'
import { resolveMediaRoot } from '../services/media/local.js'
import { mp4DurationSec } from '../services/media/mp4.js'

/**
 * Downloads the stock clips listed in media-manifest.json into the git-ignored local media directory, under the
 * stream uids and poster keys seed:demo uses. Skips files already present, so reruns are cheap. Mixkit provides the
 * poster images too. Mixkit videos have no audio track, so when ffmpeg is installed each clip gets the audio listed in
 * its manifest entry muxed in (AAC in mp4, faststart), with a synthesized bed as the fallback if that download fails.
 * A file at apps/api/demo-clips/<dare>-<user>.mp4 or <dare>.mp4 (AI-generated demo content) replaces the stock clip: it is
 * transcoded to the same format, keeps its own audio, and its poster is a frame of it. See demo-clips/README.md.
 * Every attempt seed:demo creates a clip for (derived from demo-data.ts) ends up with video, thumbnail and poster: one
 * without its own manifest entry reuses the media of another clip of the same dare, else a stock stand-in clip.
 * `seed-media.ts --check` only verifies those files exist and exits non-zero listing the missing ones.
 * ffmpeg is optional: without it the clips stay silent and a message says so. Looked up via FFMPEG_PATH, PATH, then WinGet.
 */

const run = promisify(execFile)

interface ManifestAudio {
  name: string
  kind: 'music' | 'cheer' | 'ambience'
  url: string
  license: string
}

interface ManifestClip {
  dare: string
  user: string
  sourcePage?: string
  videoUrl?: string
  thumbnailUrl?: string
  fit: 'good' | 'loose'
  audio?: ManifestAudio
  /** True for demo-clips entries, which have no download URLs. */
  aiGenerated?: boolean
}

assertNotProduction()
const root = resolveMediaRoot(process.env.LOCAL_MEDIA_DIR)

if (process.argv.includes('--check')) {
  const missing = await findMissingMedia(root)
  if (missing.length > 0) {
    console.error(`${missing.length} media file(s) missing under ${root}:\n${missing.map((m) => `  ${m}`).join('\n')}`)
    process.exit(1)
  }
  console.log(`ok   all ${seededAttempts().length} seeded clips have video, thumbnail and poster in ${root}`)
  process.exit(0)
}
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

/** Directory of ffmpeg/ffprobe, or null. FFMPEG_PATH may be the directory or the ffmpeg executable. */
async function findFfmpegDir(): Promise<string | null> {
  const exe = (name: string) => (process.platform === 'win32' ? `${name}.exe` : name)
  const candidates: string[] = []
  const given = process.env.FFMPEG_PATH?.trim()
  if (given) candidates.push((await fs.stat(given).catch(() => null))?.isDirectory() ? given : path.dirname(given))
  candidates.push(...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean))
  const winget = path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Packages')
  for (const pkg of await fs.readdir(winget).catch(() => [] as string[])) {
    if (!pkg.startsWith('Gyan.FFmpeg')) continue
    for (const build of await fs.readdir(path.join(winget, pkg)).catch(() => [] as string[])) {
      if (build.startsWith('ffmpeg-')) candidates.push(path.join(winget, pkg, build, 'bin'))
    }
  }
  for (const dir of candidates) {
    if ((await exists(path.join(dir, exe('ffmpeg')))) && (await exists(path.join(dir, exe('ffprobe'))))) return dir
  }
  return null
}

const ffmpegDir = await findFfmpegDir()
const bin = (name: string) => path.join(ffmpegDir as string, process.platform === 'win32' ? `${name}.exe` : name)

async function hasAudio(file: string): Promise<boolean> {
  const { stdout } = await run(bin('ffprobe'), ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', file])
  return stdout.trim().length > 0
}

/** Mean volume in dB from the volumedetect filter (-91 or lower is silence). */
async function meanVolume(file: string): Promise<number> {
  const { stderr } = await run(bin('ffmpeg'), ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-'])
  const m = /mean_volume: (-?[\d.]+|-inf) dB/.exec(stderr)
  return m?.[1] && m[1] !== '-inf' ? Number(m[1]) : -Infinity
}

/** lavfi sources used when a Mixkit audio download fails, so the clip is still audible. */
const SYNTH: Record<ManifestAudio['kind'], string[]> = {
  music: ['-f', 'lavfi', '-i', 'sine=f=220,volume=0.5,tremolo=f=2:d=0.9', '-f', 'lavfi', '-i', 'sine=f=330,volume=0.4,tremolo=f=4:d=0.9', '-filter_complex', '[1:a][2:a]amix=inputs=2:duration=longest[a]'],
  cheer: ['-f', 'lavfi', '-i', 'anoisesrc=color=pink:amplitude=0.5,lowpass=f=2500,tremolo=f=3:d=0.6', '-filter_complex', '[1:a]anull[a]'],
  ambience: ['-f', 'lavfi', '-i', 'anoisesrc=color=pink:amplitude=0.4,lowpass=f=1500,tremolo=f=0.5:d=0.4', '-filter_complex', '[1:a]anull[a]'],
}

const DEMO_CLIPS_DIR = fileURLToPath(new URL('../../demo-clips/', import.meta.url))

/** The drop-in AI clip for this manifest entry, if one exists. */
async function findOverride(clip: ManifestClip): Promise<string | null> {
  for (const name of [`${clip.dare}-${clip.user}`, clip.dare]) {
    const file = path.join(DEMO_CLIPS_DIR, `${name}.mp4`)
    if (await exists(file)) return file
  }
  return null
}

/** Vertical 720x1280 (scaled up/cropped to fill), 25 fps, yuv420p, bt709 tv range. */
const OVERRIDE_VF = 'scale=w=720:h=1280:force_original_aspect_ratio=increase:out_color_matrix=bt709:out_range=tv,crop=720:1280,setsar=1,fps=25,format=yuv420p'

/** Transcodes a drop-in clip to the stock encoding: H.264 Main@3.1, yuv420p, 25 fps, 720x1280, bt709 tv, AAC 44.1k, faststart. Grabs a poster frame. */
async function installOverride(src: string, video: string, thumb: string, poster: string, tmp: string): Promise<void> {
  const out = path.join(tmp, 'override.mp4')
  await run(bin('ffmpeg'), [
    '-y', '-v', 'error', '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-vf', OVERRIDE_VF,
    '-c:v', 'libx264', '-profile:v', 'main', '-level:v', '3.1', '-preset', 'medium', '-crf', '23', '-r', '25',
    '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2', '-movflags', '+faststart', out,
  ])
  const image = path.join(tmp, 'frame.jpg')
  await run(bin('ffmpeg'), ['-y', '-v', 'error', '-ss', '1', '-i', out, '-frames:v', '1', '-q:v', '3', image])
  const jpg = await fs.readFile(image)
  await put(video, await fs.readFile(out))
  await put(thumb, jpg)
  await put(poster, jpg)
}

/** True when the installed file already has the normalized encoding (so reruns skip the transcode). */
async function isNormalized(video: string): Promise<boolean> {
  const { stdout } = await run(bin('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=profile,level,pix_fmt,width,height,r_frame_rate,color_space,color_range', '-of', 'json', video])
  const v = (JSON.parse(stdout) as { streams?: Record<string, string | number>[] }).streams?.[0]
  return !!v && v.profile === 'Main' && v.level === 31 && v.pix_fmt === 'yuv420p' && v.width === 720 && v.height === 1280 && v.r_frame_rate === '25/1' && v.color_space === 'bt709' && v.color_range === 'tv'
}

/** Replaces `video` with a copy that has the clip's audio: video stream copied, AAC audio looped/trimmed to length. */
async function addAudio(video: string, audio: ManifestAudio, tmp: string): Promise<string> {
  const duration = mp4DurationSec(await fs.readFile(video)) ?? 10
  const fade = `afade=t=out:st=${Math.max(0, duration - 0.6).toFixed(2)}:d=0.6`
  const out = path.join(tmp, 'muxed.mp4')
  const common = ['-map', '0:v:0', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2', '-t', duration.toFixed(3), '-movflags', '+faststart']
  let note = `${audio.name} (${audio.license})`
  try {
    const src = path.join(tmp, 'audio.mp3')
    await fs.writeFile(src, await download(audio.url))
    await run(bin('ffmpeg'), ['-y', '-v', 'error', '-i', video, '-stream_loop', '-1', '-i', src, '-filter_complex', `[1:a]${fade}[a]`, ...common, out])
  } catch (err) {
    note = `synthesized ${audio.kind} bed (${audio.name} unavailable: ${err instanceof Error ? err.message.split('\n')[0] : String(err)})`
    const synth = SYNTH[audio.kind]
    const complex = (synth[synth.length - 1] as string).replace(/\[a\]$/, `[m];[m]${fade}[a]`)
    await run(bin('ffmpeg'), ['-y', '-v', 'error', '-i', video, ...synth.slice(0, -1), complex, ...common, out])
  }
  await fs.rename(out, video)
  return note
}

if (!ffmpegDir) console.warn('ffmpeg/ffprobe not found (set FFMPEG_PATH or add it to PATH): clips will be downloaded silent.')
// Inside the media root (not os.tmpdir) so the final rename never crosses devices.
await fs.mkdir(root, { recursive: true })
const tmp = await fs.mkdtemp(path.join(root, '.seed-media-'))

let failed = 0
for (const clip of manifest.clips) {
  const label = `${clip.dare}/${clip.user}`
  const uid = `seed-stream-${clip.dare}-${clip.user}`
  const video = path.join(root, 'videos', `${uid}.mp4`)
  const thumb = path.join(root, 'thumbnails', `${uid}.jpg`)
  const poster = path.join(root, 'objects', 'seed', 'posters', `${clip.dare}-${clip.user}.jpg`)
  try {
    const override = await findOverride(clip)
    if (override) {
      if (!ffmpegDir) throw new Error(`ffmpeg is required to use ${path.basename(override)}`)
      const stale = (await fs.stat(override)).mtimeMs > ((await fs.stat(video).catch(() => null))?.mtimeMs ?? Infinity)
      if (stale || !(await exists(video)) || !(await exists(thumb)) || !(await exists(poster)) || !(await isNormalized(video))) await installOverride(override, video, thumb, poster, tmp)
      if (!(await hasAudio(video))) throw new Error(`${path.basename(override)} has no audio track`)
      console.log(`ok   ${label} AI demo clip ${path.basename(override)}, own audio, mean volume ${(await meanVolume(video)).toFixed(1)} dB`)
      continue
    }
    if (!clip.videoUrl || !clip.thumbnailUrl || !clip.audio) throw new Error(`no download for ${clip.dare}; add demo-clips/${clip.dare}.mp4`)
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
    let sound = 'silent (no ffmpeg)'
    if (ffmpegDir) {
      if (await hasAudio(video)) sound = 'audio already present'
      else sound = `audio: ${await addAudio(video, clip.audio, tmp)}`
      const db = await meanVolume(video)
      if (!(await hasAudio(video)) || !(db > -60)) throw new Error(`output has no audible audio (mean ${db} dB)`)
      sound += `, mean volume ${db.toFixed(1)} dB`
    }
    console.log(`ok   ${label} (${clip.fit} match) ${sound}`)
  } catch (err) {
    failed++
    console.error(`FAIL ${label}: ${err instanceof Error ? err.message : String(err)} (${clip.sourcePage ?? 'no source page'})`)
  }
}

// Attempts seed:demo makes a clip for but the manifest has no entry (or no working download) for: borrow media.
const attempts = seededAttempts()
const hasMedia = async (a: { dare: string; user: string }) => (await findMissingMedia(root, [a])).length === 0
for (const a of attempts) {
  if (await hasMedia(a)) continue
  const donor = await pickDonor(a, attempts, hasMedia)
  if (!donor) {
    console.error(`FAIL ${a.dare}/${a.user}: no clip of ${a.dare} to reuse and no stock fallback`)
    failed++
    continue
  }
  const from = mediaFiles(root, donor)
  const to = mediaFiles(root, a)
  for (const key of ['video', 'thumb', 'poster'] as const) await put(to[key], await fs.readFile(from[key]))
  console.log(`ok   ${a.dare}/${a.user} reuses media of ${donor.dare}/${donor.user}`)
}

await fs.rm(tmp, { recursive: true, force: true })
console.log(`media directory: ${root}`)
if (failed > 0) {
  console.error(`${failed} clip(s) failed to download; seed:demo still works, those clips just have no file.`)
  process.exitCode = 1
}
