import { Text as RNText, type TextProps as RNTextProps } from 'react-native'
import { useTheme } from '../../theme/use-theme'
import type { SemanticColors } from '../../theme/colors'
import { typeScale, type TextVariant } from '../../theme/typography'

type Tone = keyof Pick<
  SemanticColors,
  'text' | 'textMuted' | 'textFaint' | 'accentText' | 'danger' | 'success' | 'onAccent' | 'onVideo' | 'onVideoMuted'
>

export type TextProps = RNTextProps & {
  variant?: TextVariant
  tone?: Tone
}

export function Text({ variant = 'body', tone = 'text', style, ...rest }: TextProps) {
  const { colors } = useTheme()
  const { maxFontSizeMultiplier, ...type } = typeScale[variant]
  return (
    <RNText
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      accessibilityRole={variant === 'hero' || variant === 'title' || variant === 'heading' ? 'header' : undefined}
      style={[type, { color: colors[tone] }, style]}
      {...rest}
    />
  )
}
