import { useEffect, useRef } from 'react'
import { StyleSheet, View } from 'react-native'
import Svg, { Circle } from 'react-native-svg'
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { Pressable } from '../ui/pressable'
import { useTheme } from '../../theme/use-theme'
import { springs } from '../../theme/motion'

const AnimatedCircle = Animated.createAnimatedComponent(Circle)

const SIZE = 88
const STROKE = 5
const RADIUS = (SIZE - STROKE) / 2
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

type RecordButtonProps = {
  recording: boolean
  maxSeconds: number
  disabled?: boolean
  onPress: () => void
  /** Hold-to-record: fires after a long press begins and when the finger lifts. */
  onHoldStart?: () => void
  onHoldEnd?: () => void
}

/** Shutter with a progress ring that fills over `maxSeconds` while recording. */
export function RecordButton({ recording, maxSeconds, disabled, onPress, onHoldStart, onHoldEnd }: RecordButtonProps) {
  const holding = useRef(false)
  const { colors } = useTheme()
  const reduced = useReducedMotion()
  const progress = useSharedValue(0)
  const morph = useSharedValue(0)

  useEffect(() => {
    if (recording) {
      progress.value = 0
      progress.value = withTiming(1, { duration: maxSeconds * 1000, easing: Easing.linear })
      morph.value = reduced ? withTiming(1, { duration: 0 }) : withSpring(1, springs.snappy)
    } else {
      cancelAnimation(progress)
      progress.value = withTiming(0, { duration: 150 })
      morph.value = reduced ? withTiming(0, { duration: 0 }) : withSpring(0, springs.snappy)
    }
  }, [recording, maxSeconds, reduced, progress, morph])

  const ringProps = useAnimatedProps(() => ({ strokeDashoffset: CIRCUMFERENCE * (1 - progress.value) }))
  const inner = useAnimatedStyle(() => ({
    borderRadius: 30 - 10 * morph.value,
    transform: [{ scale: 1 - 0.42 * morph.value }],
  }))

  return (
    <Pressable
      accessibilityLabel={recording ? 'Stop recording' : 'Start recording'}
      accessibilityHint="Tap to start with a countdown, or hold to record"
      hapticOnPress={false}
      scaleTo={0.94}
      disabled={disabled}
      delayLongPress={250}
      onLongPress={
        onHoldStart
          ? () => {
              holding.current = true
              onHoldStart()
            }
          : undefined
      }
      onPressOut={() => {
        if (!holding.current) return
        holding.current = false
        onHoldEnd?.()
      }}
      onPress={onPress}
      style={styles.wrap}
    >
      <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
        <Circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} stroke="rgba(255,255,255,0.4)" strokeWidth={STROKE} fill="none" />
        <AnimatedCircle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          stroke={colors.accent}
          strokeWidth={STROKE}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={CIRCUMFERENCE}
          animatedProps={ringProps}
          transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
        />
      </Svg>
      <View style={styles.center}>
        <Animated.View style={[styles.inner, { backgroundColor: colors.accent }, inner]} />
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  wrap: { width: SIZE, height: SIZE },
  center: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  inner: { width: 66, height: 66 },
})
