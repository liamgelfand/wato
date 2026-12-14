/** The API caps clips between 30 and 60 s (CLIP_MAX_SECONDS); keep the camera in step via env. */
const configured = Number(process.env.EXPO_PUBLIC_CLIP_MAX_SECONDS)

export const MIN_CLIP_SECONDS = 3
export const MAX_CLIP_SECONDS = Number.isFinite(configured) && configured > 0 ? Math.min(60, Math.max(30, Math.round(configured))) : 30

/** On-device compression: 720p at a capped bitrate keeps a 60 s clip well under the upload cap. */
export const RECORD_QUALITY = '720p' as const
export const RECORD_BITRATE = 3_000_000

export function formatClock(seconds: number, max = MAX_CLIP_SECONDS) {
  const s = Math.max(0, Math.min(max, Math.floor(seconds)))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function isLongEnough(seconds: number) {
  return seconds >= MIN_CLIP_SECONDS
}
