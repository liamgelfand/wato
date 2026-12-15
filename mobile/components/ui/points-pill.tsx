import { useEffect, useRef } from 'react'
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withSpring } from 'react-native-reanimated'
import { useTheme } from '../../theme/use-theme'
import { radii } from '../../theme/layout'
import { springs } from '../../theme/motion'
import { Text } from './text'

type PointsPillProps = {
  points: number
  size?: 'sm' | 'md'
  /** `dark` is for sitting on top of video. */
  variant?: 'default' | 'dark'
  style?: StyleProp<ViewStyle>
}

export function PointsPill({ points, size = 'sm', variant = 'default', style }: PointsPillProps) {
  const { colors } = useTheme()
  const reduced = useReducedMotion()
  const bump = useSharedValue(1)
  const previous = useRef(points)

  // Bump when points change so earning feels like something.
  useEffect(() => {
    if (previous.current !== points && !reduced) {
      bump.value = withSequence(withSpring(1.14, springs.bouncy), withSpring(1, springs.snappy))
    }
    previous.current = points
  }, [points, reduced, bump])

  const animated = useAnimatedStyle(() => ({ transform: [{ scale: bump.value }] }))
  const onVideo = variant === 'dark'

  return (
    <Animated.View
      accessible
      accessibilityLabel={`${points} points`}
      style={[
        styles.pill,
        size === 'md' && styles.md,
        {
          backgroundColor: onVideo ? colors.videoPill : colors.accentSubtle,
          borderColor: onVideo ? colors.videoPillBorder : colors.borderControl,
        },
        style,
        animated,
      ]}
    >
      <Text variant="stat" tone={onVideo ? 'onVideo' : 'accentText'} style={size === 'md' ? styles.mdText : styles.smText}>
        {points.toLocaleString()}
        <Text variant="overline" tone={onVideo ? 'onVideoMuted' : 'accentText'} style={styles.unit}>
          {' '}pts
        </Text>
      </Text>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  pill: {
    alignSelf: 'flex-start',
    borderRadius: radii.full,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  md: { paddingHorizontal: 14, paddingVertical: 7 },
  smText: { fontSize: 13 },
  mdText: { fontSize: 17, lineHeight: 21 },
  unit: { fontSize: 10, letterSpacing: 0.6 },
})
