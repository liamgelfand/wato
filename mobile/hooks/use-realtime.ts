import { useEffect, useRef } from 'react'
import type { RealtimeServerEvent } from '@wato/contracts'
import { realtime } from '../lib/auth/runtime'

/** Calls `handler` for every realtime event while the screen is mounted. Pass `attemptId` to watch a clip's live comments. */
export function useRealtime(handler: (event: RealtimeServerEvent) => void, attemptId?: string) {
  const latest = useRef(handler)
  latest.current = handler
  useEffect(() => {
    const stopListening = realtime.listen((e) => latest.current(e))
    const stopWatching = attemptId ? realtime.watchClip(attemptId) : undefined
    return () => {
      stopWatching?.()
      stopListening()
    }
  }, [attemptId])
}
