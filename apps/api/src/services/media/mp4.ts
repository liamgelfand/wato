/** Reads what the local provider needs from an MP4 without ffmpeg: the container brand and the movie duration. */

const isMp4 = (buf: Buffer) => buf.length >= 12 && buf.toString('latin1', 4, 8) === 'ftyp'

/** Duration in seconds from the `mvhd` box, or null when the file is not a readable MP4. */
export function mp4DurationSec(buf: Buffer): number | null {
  if (!isMp4(buf)) return null
  const at = buf.indexOf('mvhd', 0, 'latin1')
  if (at < 4) return null
  const body = at + 4
  const version = buf[body]
  let timescale: number
  let duration: number
  if (version === 0 && buf.length >= body + 20) {
    timescale = buf.readUInt32BE(body + 12)
    duration = buf.readUInt32BE(body + 16)
  } else if (version === 1 && buf.length >= body + 32) {
    timescale = buf.readUInt32BE(body + 20)
    duration = Number(buf.readBigUInt64BE(body + 24))
  } else {
    return null
  }
  if (timescale <= 0 || duration <= 0) return null
  return duration / timescale
}

/** The bytes of the `file` part of a multipart/form-data body (what Stream direct uploads and the mobile uploader send). */
export function multipartFile(body: Buffer, contentType: string): Buffer | null {
  const boundary = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType)
  const token = boundary?.[1] ?? boundary?.[2]
  if (!token) return null
  const delimiter = Buffer.from(`--${token}`)
  let from = body.indexOf(delimiter)
  while (from !== -1) {
    const headEnd = body.indexOf('\r\n\r\n', from)
    if (headEnd === -1) return null
    const head = body.toString('latin1', from + delimiter.length, headEnd)
    const start = headEnd + 4
    const end = body.indexOf(Buffer.from(`\r\n${delimiter.toString('latin1')}`), start)
    if (end === -1) return null
    if (/name="file"/i.test(head)) return body.subarray(start, end)
    from = end + 2
  }
  return null
}
