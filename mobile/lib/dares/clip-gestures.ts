/**
 * Pure tap / double-tap / hold state machine for a clip. A single tap pauses immediately (no waiting for a
 * possible second tap); if a second tap lands inside the window the first one is undone and it becomes a like.
 */
export const DOUBLE_TAP_MS = 300
export const DOUBLE_TAP_SLOP = 48

export type TapPoint = { t: number; x: number; y: number; pausedBefore: boolean }

export type ClipGestureState = {
  /** Paused by a tap. */
  paused: boolean
  /** Finger is down in a press-and-hold. */
  holding: boolean
  lastTap: TapPoint | null
}

export type GestureEffects = {
  like?: { x: number; y: number }
  /** Glyph to flash in the screen center. */
  flash?: 'play' | 'pause'
}

export type GestureResult = { state: ClipGestureState; effects: GestureEffects }

export const initialGestureState: ClipGestureState = { paused: false, holding: false, lastTap: null }

export const isPlaying = (s: ClipGestureState) => !s.paused && !s.holding

export function tap(s: ClipGestureState, t: number, x: number, y: number): GestureResult {
  const prev = s.lastTap
  const isDouble = !!prev && t - prev.t <= DOUBLE_TAP_MS && Math.hypot(x - prev.x, y - prev.y) <= DOUBLE_TAP_SLOP
  if (isDouble && prev) {
    // Undo the pause the first tap caused; the burst replaces the play/pause glyph. Further quick taps keep liking.
    return {
      state: { ...s, paused: prev.pausedBefore, lastTap: { t, x, y, pausedBefore: prev.pausedBefore } },
      effects: { like: { x, y } },
    }
  }
  const paused = !s.paused
  return {
    state: { ...s, paused, lastTap: { t, x, y, pausedBefore: s.paused } },
    effects: { flash: paused ? 'pause' : 'play' },
  }
}

export function holdStart(s: ClipGestureState): GestureResult {
  return { state: { ...s, holding: true, lastTap: null }, effects: {} }
}

/** Releasing a hold always resumes. */
export function holdEnd(s: ClipGestureState): GestureResult {
  return { state: { ...s, holding: false, paused: false, lastTap: null }, effects: {} }
}

export function setPaused(s: ClipGestureState, paused: boolean): GestureResult {
  return { state: { ...s, paused, lastTap: null }, effects: { flash: paused ? 'pause' : 'play' } }
}

/** Progress along the clip as 0..1, safe for unknown or zero duration. */
export function progressFraction(currentTime: number, duration: number) {
  if (!Number.isFinite(duration) || duration <= 0) return 0
  return Math.min(1, Math.max(0, currentTime / duration))
}
