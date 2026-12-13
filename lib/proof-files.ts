import path from 'path'

export const PROOF_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'video/mp4',
  'video/quicktime',
  'video/webm',
] as const

export type ProofMimeType = (typeof PROOF_MIME_TYPES)[number]

const EXTENSION_MIME: Record<string, ProofMimeType> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
}

export function isProofMimeType(type: string): type is ProofMimeType {
  return (PROOF_MIME_TYPES as readonly string[]).includes(type)
}

/** Browsers on Windows often leave `file.type` empty; infer from extension when needed. */
export function resolveProofMimeType(fileName: string, reportedType: string): ProofMimeType | null {
  if (isProofMimeType(reportedType)) {
    return reportedType
  }

  const ext = path.extname(fileName).toLowerCase()
  return EXTENSION_MIME[ext] ?? null
}

const MIME_EXTENSION: Record<ProofMimeType, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
}

/** Stored extension is derived from the validated MIME type, never from the client file name. */
export function extensionForMimeType(mime: ProofMimeType): string {
  return MIME_EXTENSION[mime]
}

/** Identify a file by its leading bytes (the declared type / extension is client-controlled). */
export function sniffMimeType(buffer: Buffer): ProofMimeType | null {
  if (buffer.length < 12) return null
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg'
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png'
  }
  const head6 = buffer.subarray(0, 6).toString('latin1')
  if (head6 === 'GIF87a' || head6 === 'GIF89a') return 'image/gif'
  if (
    buffer.subarray(0, 4).toString('latin1') === 'RIFF' &&
    buffer.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp'
  }
  if (buffer.subarray(4, 8).toString('latin1') === 'ftyp') {
    return buffer.subarray(8, 12).toString('latin1') === 'qt  ' ? 'video/quicktime' : 'video/mp4'
  }
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return 'video/webm'
  }
  return null
}

/** True when the file content agrees with the MIME type we are about to store and serve it as. */
export function contentMatchesMimeType(buffer: Buffer, mime: ProofMimeType): boolean {
  const sniffed = sniffMimeType(buffer)
  if (!sniffed) return false
  const isIsoVideo = (m: string) => m === 'video/mp4' || m === 'video/quicktime'
  return sniffed === mime || (isIsoVideo(sniffed) && isIsoVideo(mime))
}
