import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native'
import { useTheme } from '../../theme/use-theme'
import { MIN_TOUCH, hitSlop, radii } from '../../theme/layout'
import { pressScale } from '../../theme/motion'
import { Icon, type IconName } from './icon'
import { Pressable, type AppPressableProps } from './pressable'

type IconButtonProps = Omit<AppPressableProps, 'style' | 'children' | 'accessibilityLabel'> & {
  icon: IconName
  /** Required: icon-only controls need a spoken name. */
  label: string
  /** `video`: translucent dark disc, for controls floating over video. */
  variant?: 'plain' | 'filled' | 'video'
  size?: number
  style?: StyleProp<ViewStyle>
}

export function IconButton({ icon, label, variant = 'plain', size = 22, style, ...rest }: IconButtonProps) {
  const { colors } = useTheme()
  const fg = variant === 'video' ? colors.onVideo : colors.text
  const bg =
    variant === 'video' ? 'rgba(0,0,0,0.38)' : variant === 'filled' ? colors.surfaceRaised : 'transparent'

  return (
    <Pressable
      accessibilityLabel={label}
      hitSlop={hitSlop}
      scaleTo={pressScale.icon}
      style={[styles.base, { backgroundColor: bg }, style]}
      {...rest}
    >
      <Icon name={icon} size={size} color={fg} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
