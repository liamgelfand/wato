import { useEffect, useSyncExternalStore } from 'react'
import { uploadQueue } from '../lib/dares/upload-platform'

/** Live upload jobs; also resumes any persisted ones the first time it is used. */
export function useUploadJobs() {
  useEffect(() => {
    void uploadQueue.restore()
  }, [])
  return useSyncExternalStore(uploadQueue.subscribe, uploadQueue.getJobs)
}
