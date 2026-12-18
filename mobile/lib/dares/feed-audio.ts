import { useSyncExternalStore } from 'react'

/**
 * Session-wide mute choice for clip playback. Defaults to sound on; the toggle is remembered until the app
 * restarts. expo-video puts the iOS audio session in `.playback`, so audio plays with the silent switch on.
 */
let muted = false
const listeners = new Set<() => void>()

export const feedAudio = {
  isMuted: () => muted,
  setMuted(next: boolean) {
    if (next === muted) return
    muted = next
    listeners.forEach((l) => l())
  },
  toggle() {
    feedAudio.setMuted(!muted)
  },
  subscribe(l: () => void) {
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  },
}

export function useFeedMuted() {
  return useSyncExternalStore(feedAudio.subscribe, feedAudio.isMuted)
}
