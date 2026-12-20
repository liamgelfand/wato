import { TAB_BAR_GAP, TAB_BAR_HEIGHT, TAB_BAR_MARGIN, TAB_BAR_MAX_WIDTH } from '../theme/layout'

/** The bar has one slot per route plus the center capture button. */
export const TAB_SLOTS = 5
/** Slot taken by the capture button; routes skip over it. */
export const CAPTURE_SLOT = 2

/** Bar slot for a route index (0..3). */
export function routeSlot(routeIndex: number): number {
  return routeIndex < CAPTURE_SLOT ? routeIndex : routeIndex + 1
}

/** Distance from the screen bottom to the top of the floating pill (overlay controls sit above this). */
export function tabBarInset(bottomInset: number): number {
  return TAB_BAR_HEIGHT + TAB_BAR_GAP + bottomInset
}

/** Spacer for scrolling screens whose shell already pads the safe-area bottom. */
export const TAB_BAR_CLEARANCE = TAB_BAR_HEIGHT + TAB_BAR_GAP

/** Pill width: inset from both edges, capped on wide screens. */
export function pillWidth(screenWidth: number): number {
  return Math.max(0, Math.min(screenWidth - 2 * TAB_BAR_MARGIN, TAB_BAR_MAX_WIDTH))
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
