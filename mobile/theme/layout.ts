export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
} as const

export const radii = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 20,
  xl: 28,
  full: 999,
} as const

/** Apple HIG minimum; hitSlop covers the gap on smaller visuals. */
export const MIN_TOUCH = 44

export const hitSlop = { top: 8, bottom: 8, left: 8, right: 8 } as const

export const TAB_BAR_HEIGHT = 60
