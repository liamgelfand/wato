import type { TextStyle } from 'react-native'

// Display: Bricolage Grotesque (SIL OFL 1.1) — characterful, for headings and big numbers.
// Text: DM Sans (SIL OFL 1.1) — clean and legible at small sizes.
export const fontFamily = {
  display: 'BricolageGrotesque_700Bold',
  displayHeavy: 'BricolageGrotesque_800ExtraBold',
  regular: 'DMSans_400Regular',
  medium: 'DMSans_500Medium',
  semiBold: 'DMSans_600SemiBold',
  bold: 'DMSans_700Bold',
} as const

export type TextVariant =
  | 'hero'
  | 'title'
  | 'heading'
  | 'subheading'
  | 'body'
  | 'bodyStrong'
  | 'label'
  | 'caption'
  | 'overline'
  | 'stat'

type VariantStyle = Pick<
  TextStyle,
  'fontFamily' | 'fontSize' | 'lineHeight' | 'letterSpacing' | 'textTransform' | 'fontVariant'
> & {
  /** Cap for dynamic type so dense layouts do not break. */
  maxFontSizeMultiplier: number
}

const tabular: TextStyle['fontVariant'] = ['tabular-nums']

export const typeScale: Record<TextVariant, VariantStyle> = {
  hero: { fontFamily: fontFamily.displayHeavy, fontSize: 40, lineHeight: 42, letterSpacing: -1.2, maxFontSizeMultiplier: 1.2 },
  title: { fontFamily: fontFamily.displayHeavy, fontSize: 28, lineHeight: 31, letterSpacing: -0.7, maxFontSizeMultiplier: 1.3 },
  heading: { fontFamily: fontFamily.display, fontSize: 22, lineHeight: 26, letterSpacing: -0.4, maxFontSizeMultiplier: 1.3 },
  subheading: { fontFamily: fontFamily.display, fontSize: 18, lineHeight: 23, letterSpacing: -0.2, maxFontSizeMultiplier: 1.4 },
  body: { fontFamily: fontFamily.regular, fontSize: 16, lineHeight: 23, maxFontSizeMultiplier: 1.6 },
  bodyStrong: { fontFamily: fontFamily.semiBold, fontSize: 16, lineHeight: 23, maxFontSizeMultiplier: 1.6 },
  label: { fontFamily: fontFamily.semiBold, fontSize: 14, lineHeight: 18, letterSpacing: 0.1, maxFontSizeMultiplier: 1.4 },
  caption: { fontFamily: fontFamily.medium, fontSize: 13, lineHeight: 17, maxFontSizeMultiplier: 1.4 },
  overline: { fontFamily: fontFamily.bold, fontSize: 11, lineHeight: 14, letterSpacing: 1, textTransform: 'uppercase', maxFontSizeMultiplier: 1.3 },
  // Points and counts: tabular numerals so digits do not jitter while ticking.
  stat: { fontFamily: fontFamily.bold, fontSize: 14, lineHeight: 18, fontVariant: tabular, maxFontSizeMultiplier: 1.3 },
}

export const tabularNums = tabular
