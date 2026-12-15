import { useEffect } from 'react'
import { StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native'
import Animated, {
  Easing,
  cancelAnimation,
  makeMutable,
  useAnimatedStyle,
  useReducedMotion,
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

// One shared opacity pulse drives every mounted skeleton (UI thread, no per-item animation).
// It runs only while at least one skeleton is mounted.
const pulse = makeMutable(1)
let mounted = 0

function usePulse(reduced: boolean) {
  useEffect(() => {
    if (reduced) return
    if (mounted++ === 0) {
      pulse.value = withRepeat(withTiming(0.45, { duration: 800, easing: Easing.inOut(Easing.quad) }), -1, true)
    }
    return () => {
      if (--mounted === 0) {
        cancelAnimation(pulse)
        pulse.value = 1
      }
    }
  }, [reduced])
}

function Skeleton({ height = 16, width = '100%', radius = radii.xs, style }: SkeletonProps) {
  const { colors } = useTheme()
  const reduced = useReducedMotion()
  usePulse(reduced)

  const animated = useAnimatedStyle(() => ({ opacity: pulse.value }))

  return (
    <Animated.View
      accessible={false}
      importantForAccessibility="no"
      style={[{ height, width, borderRadius: radius, backgroundColor: colors.skeletonShimmer }, style, animated]}
    />
  )
}

function SkeletonCard() {
  const { colors } = useTheme()
  return (
    <View
      accessibilityLabel="Loading"
      style={[styles.card, { backgroundColor: colors.surfaceRaised, borderColor: colors.borderCard }]}
    >
      <View style={styles.row}>
        <Skeleton height={44} width={44} radius={radii.full} />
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
