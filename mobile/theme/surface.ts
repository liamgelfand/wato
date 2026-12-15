import { Platform, StyleSheet, type ViewStyle } from 'react-native'
import type { AppColors } from './colors'
import { radii } from './layout'

/** Smooth iOS corners; ignored on Android. Spread into rounded containers. */
export const continuous = (Platform.OS === 'ios' ? { borderCurve: 'continuous' } : {}) as ViewStyle

/**
 * Bordered card container. Dark mode has no shadows (stepped tints + border);
 * light mode gets one low shadow.
 */
export function cardStyle(colors: AppColors, isDark: boolean, radius: number = radii.lg): ViewStyle {
  return {
    backgroundColor: colors.surfaceRaised,
    borderColor: colors.borderCard,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius,
    ...continuous,
    ...(isDark
      ? null
      : {
          shadowColor: colors.shadow,
          shadowOpacity: 0.08,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 2 },
          elevation: 1,
        }),
  }
}
