/** Pure swipe-to-act decisions, shared by every swipeable row. Worklet-safe (no imports, no closures). */

export type SwipeSide = 'start' | 'end'

/** Fraction of the row width that commits an action. */
export const SWIPE_COMMIT_FRACTION = 0.32
/** Flick speed (px/s) that commits regardless of distance, as long as the drag went the same way. */
export const SWIPE_COMMIT_VELOCITY = 800
/** Never commit on less than this, so a twitchy flick does not fire an action. */
export const SWIPE_MIN_DISTANCE = 24
/** Past the threshold the row follows the finger at this ratio (rubber band). */
export const SWIPE_RESISTANCE = 0.55

/** Distance at which the action arms (haptic fires, reveal flips to "release to confirm"). */
export function commitDistance(width: number): number {
  'worklet'
  return Math.max(SWIPE_MIN_DISTANCE, width * SWIPE_COMMIT_FRACTION)
}

/** Maps raw finger translation to row offset: 1:1 until the threshold, then damped. */
export function dampedOffset(translation: number, width: number): number {
  'worklet'
  const limit = commitDistance(width)
  const abs = Math.abs(translation)
  if (abs <= limit) return translation
  const over = (abs - limit) * SWIPE_RESISTANCE
  return Math.sign(translation) * (limit + over)
}

/** True once the finger is far enough that releasing would commit. */
export function isArmed(translation: number, width: number): boolean {
  'worklet'
  return Math.abs(translation) >= commitDistance(width)
}

/**
 * Which side (if any) a released swipe commits to. Positive translation is a rightward drag.
 * `start` = swiped right (accept), `end` = swiped left (dismiss). A side not enabled never commits.
 */
export function resolveSwipe(
  translation: number,
  velocity: number,
  width: number,
  enabled: { start: boolean; end: boolean },
): SwipeSide | null {
  'worklet'
  const side: SwipeSide | null = translation > 0 ? 'start' : translation < 0 ? 'end' : null
  if (!side || !enabled[side]) return null
  const abs = Math.abs(translation)
  if (abs < SWIPE_MIN_DISTANCE) return null
  const sameDirection = side === 'start' ? velocity > 0 : velocity < 0
  const flick = sameDirection && Math.abs(velocity) >= SWIPE_COMMIT_VELOCITY
  return abs >= commitDistance(width) || flick ? side : null
}
