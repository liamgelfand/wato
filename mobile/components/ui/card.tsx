import { View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native'
import { radii } from '../../theme/layout'
import { cardStyle } from '../../theme/surface'
import { useTheme } from '../../theme/use-theme'

/** Style for a bordered card surface; spread onto Pressables or Views that need to be cards. */
export function useCardStyle(radius: number = radii.lg): ViewStyle {
  const { colors, isDark } = useTheme()
  return cardStyle(colors, isDark, radius)
}

type CardProps = ViewProps & { radius?: number; style?: StyleProp<ViewStyle> }

/** Bordered container: raised surface + borderCard, shadow in light mode only. */
export function Card({ radius, style, ...rest }: CardProps) {
  const base = useCardStyle(radius)
  return <View style={[base, style]} {...rest} />
}
