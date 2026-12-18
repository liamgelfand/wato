import { TAB_BAR_HEIGHT } from '../theme/layout'

/** The bar has one slot per route plus the center capture button. */
export const TAB_SLOTS = 5
/** Slot taken by the capture button; routes skip over it. */
export const CAPTURE_SLOT = 2

/** Bar slot for a route index (0..3). */
export function routeSlot(routeIndex: number): number {
  return routeIndex < CAPTURE_SLOT ? routeIndex : routeIndex + 1
}

/** Height the floating bar occupies, i.e. how much content must clear at the bottom. */
export function tabBarInset(bottomInset: number): number {
  return TAB_BAR_HEIGHT + bottomInset
}

/**
 * Interpolation tables for the sliding indicator: pager position (fractional route index)
 * -> left offset of the indicator, so it tracks the finger and hops over the capture slot.
 */
export function indicatorRanges(routeCount: number, barWidth: number, indicatorWidth: number) {
  const slotWidth = barWidth / TAB_SLOTS
  const inputRange: number[] = []
  const outputRange: number[] = []
  for (let i = 0; i < routeCount; i++) {
    inputRange.push(i)
    outputRange.push((routeSlot(i) + 0.5) * slotWidth - indicatorWidth / 2)
  }
  return { inputRange, outputRange }
}
