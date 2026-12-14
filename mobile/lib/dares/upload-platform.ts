import * as FileSystem from 'expo-file-system/legacy'
import { api } from '../auth/runtime'
import { sleep } from './sleep'
import { UploadQueue, type UploadDeps, type UploadJob } from './upload-queue'

const STORE_FILE = `${FileSystem.documentDirectory ?? ''}wato-uploads.json`
const CLIP_DIR = `${FileSystem.documentDirectory ?? ''}clips/`

/** Keep the recording somewhere the OS will not purge while the upload waits. */
export async function persistClip(uri: string): Promise<string> {
  await FileSystem.makeDirectoryAsync(CLIP_DIR, { intermediates: true }).catch(() => undefined)
  const dest = `${CLIP_DIR}${Date.now()}.mp4`
  await FileSystem.copyAsync({ from: uri, to: dest })
  await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined)
  return dest
}

const store: UploadDeps['store'] = {
  async load() {
    try {
      return JSON.parse(await FileSystem.readAsStringAsync(STORE_FILE)) as UploadJob[]
    } catch {
      return []
    }
  },
  save: (jobs) => FileSystem.writeAsStringAsync(STORE_FILE, JSON.stringify(jobs)),
}

const deps: UploadDeps = {
  startAttempt: (dareId) => api.dares.startAttempt(dareId),
  async uploadVideo(target, uri, onProgress) {
    // Stream direct upload is a multipart POST with a `file` field. Never log the one-time URL.
    const task = FileSystem.createUploadTask(
      target.url,
      uri,
      {
        httpMethod: target.method,
        uploadType: FileSystem.FileSystemUploadType.MULTIPART,
        fieldName: 'file',
        mimeType: 'video/mp4',
        headers: target.headers,
      },
      (p) => onProgress(p.totalBytesExpectedToSend > 0 ? p.totalBytesSent / p.totalBytesExpectedToSend : 0),
    )
    const res = await task.uploadAsync()
    if (!res || res.status < 200 || res.status >= 300) throw new Error(`Upload failed (${res?.status ?? 'no response'})`)
  },
  markUploaded: (id) => api.attempts.uploaded(id),
  getAttempt: (id) => api.attempts.get(id),
  sleep,
  now: Date.now,
  store,
  discardFile: (uri) => FileSystem.deleteAsync(uri, { idempotent: true }),
}

export const uploadQueue = new UploadQueue(deps)
