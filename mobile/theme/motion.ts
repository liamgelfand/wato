import { Easing, type WithSpringConfig, type WithTimingConfig } from 'react-native-reanimated'

export const duration = {
  instant: 90,
  fast: 160,
  base: 240,
  slow: 380,
} as const

// Light-mass, slightly under-damped: snappy with a touch of life, no wobble.
export const springs = {
  press: { damping: 18, stiffness: 520, mass: 0.6 },
  snappy: { damping: 20, stiffness: 340, mass: 0.8 },
  bouncy: { damping: 12, stiffness: 300, mass: 0.7 },
  /** Tab indicator / pill: quick, interruptible, no overshoot. */
  indicator: { damping: 22, stiffness: 420, mass: 0.7 },
  sheet: { damping: 28, stiffness: 300, mass: 1 },
} satisfies Record<string, WithSpringConfig>

export const timing = {
  fast: { duration: duration.fast, easing: Easing.out(Easing.cubic) },
  base: { duration: duration.base, easing: Easing.out(Easing.cubic) },
  exit: { duration: duration.fast, easing: Easing.in(Easing.cubic) },
} satisfies Record<string, WithTimingConfig>

export const pressScale = {
  button: 0.97,
  icon: 0.88,
  card: 0.985,
  tab: 0.92,
} as const
