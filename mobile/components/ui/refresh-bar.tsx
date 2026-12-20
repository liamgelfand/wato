import { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated'
import { timing } from '../../theme/motion'
import { useTheme } from '../../theme/use-theme'

const HEIGHT = 2
const SEGMENT = 0.3

/** Thin refresh indicator that overlays content (absolute, never changes layout). Fades in/out on the UI thread. */
export function RefreshBar({ active }: { active: boolean }) {
  const { colors } = useTheme()
  const reduced = useReducedMotion()
  const visible = useSharedValue(0)
  const sweep = useSharedValue(0)
  const width = useSharedValue(0)

  useEffect(() => {
    visible.value = withTiming(active ? 1 : 0, timing.fast)
    if (active && !reduced) {
      sweep.value = 0
      sweep.value = withRepeat(withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.quad) }), -1, false)
    } else {
      cancelAnimation(sweep)
    }
  }, [active, reduced, visible, sweep])

  const track = useAnimatedStyle(() => ({ opacity: visible.value }))
  const fill = useAnimatedStyle(() => ({
    transform: [{ translateX: reduced ? 0 : (sweep.value * (1 + SEGMENT) - SEGMENT) * width.value }],
  }))

  return (
    <Animated.View
      pointerEvents="none"
      accessible={false}
      style={[styles.track, track]}
      onLayout={(e) => {
        width.value = e.nativeEvent.layout.width
      }}
    >
      <View style={styles.clip}>
        <Animated.View style={[styles.fill, { backgroundColor: colors.accent }, fill]} />
      </View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  track: { position: 'absolute', left: 0, right: 0, top: 0, height: HEIGHT },
  clip: { flex: 1, overflow: 'hidden' },
  fill: { height: HEIGHT, width: `${SEGMENT * 100}%` },
})
