import { Pressable as RNPressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { haptic } from '../../theme/haptics'
import { pressScale, springs, timing } from '../../theme/motion'

const AnimatedPressable = Animated.createAnimatedComponent(RNPressable)

export type AppPressableProps = Omit<PressableProps, 'style' | 'children'> & {
  children?: React.ReactNode
  style?: StyleProp<ViewStyle>
  /** Scale while pressed. Set to 1 to disable. */
  scaleTo?: number
  /** Haptic fired on press. `false` disables. */
  hapticOnPress?: keyof typeof haptic | false
}

/** Base tappable: scale-on-press (transform only, runs on the UI thread) + haptic. */
export function Pressable({
  children,
  style,
  scaleTo = pressScale.button,
  hapticOnPress = 'press',
  onPress,
  onPressIn,
  onPressOut,
  disabled,
  ...rest
}: AppPressableProps) {
  const reduced = useReducedMotion()
  const pressed = useSharedValue(0)

  const animated = useAnimatedStyle(() => {
    if (reduced) return { opacity: 1 - pressed.value * 0.35 }
    return { transform: [{ scale: 1 + (scaleTo - 1) * pressed.value }] }
  })

  return (
    <AnimatedPressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPressIn={(e) => {
        pressed.value = withSpring(1, springs.press)
        onPressIn?.(e)
      }}
      onPressOut={(e) => {
        pressed.value = reduced ? withTiming(0, timing.fast) : withSpring(0, springs.press)
        onPressOut?.(e)
      }}
      onPress={(e) => {
        if (hapticOnPress) haptic[hapticOnPress]()
        onPress?.(e)
      }}
      style={[style, animated]}
      {...rest}
    >
      {children}
    </AnimatedPressable>
  )
}
