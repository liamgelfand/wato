// Legacy token module used by pre-v2 screens. New code should import from `theme/`.
// Values are derived from the v2 palette so old screens pick up the new look.
import { darkAppColors, lightAppColors, type AppColors } from '../theme/colors'
import { fontFamily } from '../theme/typography'
import { radii, spacing as spacingTokens } from '../theme/layout'

export const fonts = {
  regular: fontFamily.regular,
  medium: fontFamily.medium,
  semiBold: fontFamily.semiBold,
  bold: fontFamily.bold,
  extraBold: fontFamily.displayHeavy,
}

export const lightColors = lightAppColors
export const darkColors = darkAppColors

// Static (light) colors for module-level StyleSheets.
export const colors = lightColors

export type { AppColors }

export const spacing = spacingTokens

export const radius = radii

export const typography = {
  title: {
    fontSize: 28,
    fontWeight: '800' as const,
    letterSpacing: -0.7,
    fontFamily: fontFamily.displayHeavy,
    lineHeight: 32,
  },
  heading: {
    fontSize: 22,
    fontWeight: '700' as const,
    letterSpacing: -0.4,
    fontFamily: fontFamily.display,
    lineHeight: 27,
  },
  body: {
    fontSize: 16,
    fontWeight: '400' as const,
    lineHeight: 24,
    fontFamily: fontFamily.regular,
  },
  caption: {
    fontSize: 13,
    fontWeight: '500' as const,
    lineHeight: 18,
    fontFamily: fontFamily.medium,
  },
  label: {
    fontSize: 14,
    fontWeight: '600' as const,
    fontFamily: fontFamily.semiBold,
  },
  overline: {
    fontSize: 11,
    fontWeight: '700' as const,
    letterSpacing: 0.8,
    textTransform: 'uppercase' as const,
    fontFamily: fontFamily.bold,
  },
}

// Prefer borders and tone over shadows in v2; kept for old screens.
export const shadows = {
  sm: { shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.06, shadowRadius: 4, elevation: 2 },
  md: { shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.1, shadowRadius: 8, elevation: 4 },
  lg: { shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.14, shadowRadius: 16, elevation: 8 },
}
