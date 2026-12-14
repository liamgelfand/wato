import { useEffect } from 'react'
import { StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated'
import { useTheme } from '../../theme/use-theme'
import { radii, spacing } from '../../theme/layout'

type SkeletonProps = {
  height?: number
  width?: DimensionValue
  radius?: number
  style?: StyleProp<ViewStyle>
}

// Opacity pulse on the UI thread: no per-frame color interpolation, no layout work.
function Skeleton({ height = 16, width = '100%', radius = radii.xs, style }: SkeletonProps) {
  const { colors } = useTheme()
  const reduced = useReducedMotion()
  const pulse = useSharedValue(1)

  useEffect(() => {
    if (reduced) return
    pulse.value = withRepeat(withTiming(0.45, { duration: 800, easing: Easing.inOut(Easing.quad) }), -1, true)
  }, [reduced, pulse])

  const animated = useAnimatedStyle(() => ({ opacity: pulse.value }))

  return (
    <Animated.View
      accessible={false}
      importantForAccessibility="no"
      style={[{ height, width, borderRadius: radius, backgroundColor: colors.border }, style, animated]}
    />
  )
}

function SkeletonCard() {
  const { colors } = useTheme()
  return (
    <View
      accessibilityLabel="Loading"
      style={[styles.card, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}
    >
      <View style={styles.row}>
        <Skeleton height={44} width={44} radius={22} />
        <View style={styles.lines}>
          <Skeleton height={14} width="55%" />
          <Skeleton height={12} width="80%" style={{ marginTop: 8 }} />
        </View>
      </View>
      <Skeleton height={14} width="70%" style={{ marginTop: 12 }} />
    </View>
  )
}

function SkeletonList({ count = 3 }: { count?: number }) {
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <SkeletonCard key={i} />
      ))}
    </>
  )
}

export { Skeleton, SkeletonCard, SkeletonList }

const styles = StyleSheet.create({
  card: {
    borderRadius: radii.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  lines: { flex: 1 },
})
