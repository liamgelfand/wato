import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { KeyboardAvoidingView, Modal, Platform, Pressable as RNPressable, StyleSheet, View, useWindowDimensions } from 'react-native'
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler'
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../../theme/use-theme'
import { radii, spacing } from '../../theme/layout'
import { springs, timing } from '../../theme/motion'
import { haptic } from '../../theme/haptics'
import { Text } from './text'

type SheetProps = {
  visible: boolean
  onClose: () => void
  title?: string
  children: ReactNode
}

const DISMISS_DISTANCE = 110
const DISMISS_VELOCITY = 900

/** Bottom sheet: drag the handle/body down to dismiss, tap the scrim, or use Android back. */
export function Sheet({ visible, onClose, title, children }: SheetProps) {
  const { colors } = useTheme()
  const insets = useSafeAreaInsets()
  const { height: screenHeight } = useWindowDimensions()
  const reduced = useReducedMotion()
  const [mounted, setMounted] = useState(visible)
  const translateY = useSharedValue(screenHeight)
  const startY = useSharedValue(0)

  const unmount = useCallback(() => setMounted(false), [])

  useEffect(() => {
    if (visible) {
      setMounted(true)
      translateY.value = screenHeight
      translateY.value = reduced ? withTiming(0, timing.fast) : withSpring(0, springs.sheet)
    } else if (mounted) {
      translateY.value = withTiming(screenHeight, timing.exit, (done) => {
        if (done) scheduleOnRN(unmount)
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  const close = useCallback(() => {
    haptic.select()
    onClose()
  }, [onClose])

  const pan = Gesture.Pan()
    .onStart(() => {
      startY.value = translateY.value
    })
    .onUpdate((e) => {
      translateY.value = Math.max(0, startY.value + e.translationY)
    })
    .onEnd((e) => {
      if (e.translationY > DISMISS_DISTANCE || e.velocityY > DISMISS_VELOCITY) {
        scheduleOnRN(close)
      } else {
        translateY.value = withSpring(0, springs.snappy)
      }
    })

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: translateY.value }] }))
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateY.value, [0, screenHeight * 0.6], [1, 0], 'clamp'),
  }))

  if (!mounted) return null

  return (
    <Modal transparent statusBarTranslucent animationType="none" onRequestClose={onClose}>
      <GestureHandlerRootView style={styles.root}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.root}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }, scrimStyle]}>
          <RNPressable
            style={StyleSheet.absoluteFill}
            onPress={close}
            accessibilityRole="button"
            accessibilityLabel="Close"
          />
        </Animated.View>
        <GestureDetector gesture={pan}>
          <Animated.View
            accessibilityViewIsModal
            style={[
              styles.sheet,
              {
                backgroundColor: colors.surfaceRaised,
                borderColor: colors.borderCard,
                paddingBottom: Math.max(insets.bottom, spacing.md),
                maxHeight: screenHeight * 0.85,
              },
              sheetStyle,
            ]}
          >
            <View style={styles.handleZone}>
              <View style={[styles.handle, { backgroundColor: colors.borderInput }]} />
            </View>
            {title ? (
              <Text variant="heading" style={styles.title}>
                {title}
              </Text>
            ) : null}
            {children}
          </Animated.View>
        </GestureDetector>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    paddingHorizontal: spacing.md,
  },
  handleZone: { alignItems: 'center', paddingTop: spacing.sm + 2, paddingBottom: spacing.sm + 2 },
  handle: { width: 40, height: 4, borderRadius: 2 },
  title: { marginBottom: spacing.md },
})
