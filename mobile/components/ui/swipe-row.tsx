import { useCallback, useState, type ReactNode } from 'react'
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { commitDistance, dampedOffset, isArmed, resolveSwipe, type SwipeSide } from '../../lib/gestures/swipe'
import { haptic } from '../../theme/haptics'
import { radii, spacing } from '../../theme/layout'
import { springs, timing } from '../../theme/motion'
import { useTheme } from '../../theme/use-theme'
import { Icon, type IconName } from './icon'
import { Text } from './text'

export type SwipeAction = {
  label: string
  icon: IconName
  /** Runs after the row has flown off. Return nothing; the parent removes/updates the row. */
  onCommit: () => void
  /** Spring back instead of flying off (the action navigates away or keeps the row). */
  snapBack?: boolean
}

type Props = {
  /** Swipe right. */
  start?: SwipeAction
  /** Swipe left. */
  end?: SwipeAction
  disabled?: boolean
  /** Match the child card's corner radius. */
  radius?: number
  children: ReactNode
}

/**
 * Swipe a row right/left to act. The row follows the finger, a coloured action is revealed underneath, a haptic
 * fires when releasing would commit, and it springs back if cancelled. Always pair it with visible buttons or
 * menu items: the same actions are exposed to assistive tech via accessibilityActions.
 */
export function SwipeRow({ start, end, disabled, radius = radii.lg, children }: Props) {
  const { colors } = useTheme()
  const reduced = useReducedMotion()
  const [width, setWidth] = useState(0)
  const x = useSharedValue(0)
  const armed = useSharedValue(false)
  const w = useSharedValue(0)

  const onLayout = (e: LayoutChangeEvent) => {
    w.value = e.nativeEvent.layout.width
    setWidth(e.nativeEvent.layout.width)
  }

  const commit = useCallback(
    (side: SwipeSide) => {
      haptic.react()
      ;(side === 'start' ? start : end)?.onCommit()
    },
    [start, end],
  )
  const tick = useCallback(() => haptic.select(), [])

  const enabled = { start: !!start, end: !!end }

  const pan = Gesture.Pan()
    .enabled(!disabled && (!!start || !!end))
    // Horizontal intent only, so vertical scrolling and the tab pager's own swipe stay unaffected until committed.
    .activeOffsetX([-14, 14])
    .failOffsetY([-10, 10])
    .onUpdate((e) => {
      const side = e.translationX > 0 ? 'start' : 'end'
      if (!enabled[side]) {
        x.value = 0
        return
      }
      x.value = dampedOffset(e.translationX, w.value)
      const nowArmed = isArmed(e.translationX, w.value)
      if (nowArmed !== armed.value) {
        armed.value = nowArmed
        if (nowArmed) scheduleOnRN(tick)
      }
    })
    .onEnd((e) => {
      armed.value = false
      const side = resolveSwipe(e.translationX, e.velocityX, w.value, enabled)
      if (!side) {
        x.value = withSpring(0, springs.snappy)
        return
      }
      if ((side === 'start' ? start : end)?.snapBack) {
        x.value = withSpring(0, springs.snappy)
        scheduleOnRN(commit, side)
        return
      }
      const target = (side === 'start' ? 1 : -1) * w.value
      x.value = withTiming(target, timing.base, (done) => {
        if (done) scheduleOnRN(commit, side)
      })
    })

  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }))
  const startStyle = useAnimatedStyle(() => ({
    opacity: interpolate(x.value, [0, 24], [0, 1], 'clamp'),
    transform: [{ scale: reduced ? 1 : interpolate(x.value, [0, commitDistance(w.value || 1)], [0.7, 1.1], 'clamp') }],
  }))
  const endStyle = useAnimatedStyle(() => ({
    opacity: interpolate(x.value, [0, -24], [0, 1], 'clamp'),
    transform: [{ scale: reduced ? 1 : interpolate(x.value, [0, -commitDistance(w.value || 1)], [0.7, 1.1], 'clamp') }],
  }))

  const a11yActions = [
    ...(start ? [{ name: 'swipeStart', label: start.label }] : []),
    ...(end ? [{ name: 'swipeEnd', label: end.label }] : []),
  ]

  return (
    <View
      onLayout={onLayout}
      style={[styles.wrap, { borderRadius: radius }]}
      accessibilityActions={a11yActions.length ? a11yActions : undefined}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'swipeStart') start?.onCommit()
        else if (e.nativeEvent.actionName === 'swipeEnd') end?.onCommit()
      }}
    >
      {start ? (
        <View pointerEvents="none" style={[styles.reveal, styles.revealStart, { backgroundColor: colors.accent }]}>
          <Animated.View style={[styles.revealContent, startStyle]}>
            <Icon name={start.icon} size={22} color={colors.onAccent} />
            <Text variant="label" style={{ color: colors.onAccent }}>
              {start.label}
            </Text>
          </Animated.View>
        </View>
      ) : null}
      {end ? (
        <View pointerEvents="none" style={[styles.reveal, styles.revealEnd, { backgroundColor: colors.borderInput }]}>
          <Animated.View style={[styles.revealContent, endStyle]}>
            <Text variant="label">{end.label}</Text>
            <Icon name={end.icon} size={22} color={colors.text} />
          </Animated.View>
        </View>
      ) : null}
      <GestureDetector gesture={pan}>
        <Animated.View style={[rowStyle, width ? { width } : null]}>{children}</Animated.View>
      </GestureDetector>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { overflow: 'hidden' },
  reveal: { ...StyleSheet.absoluteFill, justifyContent: 'center', paddingHorizontal: spacing.lg },
  revealStart: { alignItems: 'flex-start' },
  revealEnd: { alignItems: 'flex-end' },
  revealContent: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
})
