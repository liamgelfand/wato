import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, {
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
import { Pressable } from './pressable'
import { Icon, type IconName } from './icon'
import { Text } from './text'

type ToastTone = 'neutral' | 'success' | 'error'

type ToastOptions = {
  message: string
  tone?: ToastTone
  durationMs?: number
  /** Inline action (e.g. Undo). Tapping it dismisses the toast. */
  actionLabel?: string
  onAction?: () => void
}

type ToastContextValue = { show: (options: ToastOptions) => void }

const ToastContext = createContext<ToastContextValue>({ show: () => {} })

export function useToast() {
  return useContext(ToastContext)
}

const ICONS: Record<ToastTone, IconName> = {
  neutral: 'information-circle',
  success: 'checkmark-circle',
  error: 'alert-circle',
}

/** Mount once at the root. Toasts overlay the app; one at a time, latest wins. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const { colors } = useTheme()
  const insets = useSafeAreaInsets()
  const reduced = useReducedMotion()
  const [toast, setToast] = useState<(ToastOptions & { id: number }) | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const progress = useSharedValue(0)

  const clearToast = useCallback(() => setToast(null), [])

  const hide = useCallback(() => {
    progress.value = withTiming(0, timing.exit, (done) => {
      // Unmount once hidden so an invisible action button can't be tapped.
      if (done) scheduleOnRN(clearToast)
    })
  }, [progress, clearToast])

  const show = useCallback(
    (options: ToastOptions) => {
      if (timer.current) clearTimeout(timer.current)
      setToast({ ...options, id: Date.now() })
      if (options.tone === 'error') haptic.error()
      else if (options.tone === 'success') haptic.post()
      progress.value = reduced ? withTiming(1, timing.fast) : withSpring(1, springs.snappy)
      timer.current = setTimeout(hide, options.durationMs ?? 2600)
    },
    [hide, progress, reduced]
  )

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  const animated = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * -24 }],
  }))

  const value = useMemo(() => ({ show }), [show])
  const tone = toast?.tone ?? 'neutral'
  const iconColor = tone === 'success' ? colors.success : tone === 'error' ? colors.danger : colors.accentText

  return (
    <ToastContext.Provider value={value}>
      {children}
      <View pointerEvents="box-none" style={[styles.layer, { top: insets.top + spacing.sm }]}>
        {toast ? (
          <Animated.View
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
            style={[styles.toast, { backgroundColor: colors.surfaceRaised, borderColor: colors.borderCard }, animated]}
          >
            <Icon name={ICONS[tone]} size={20} color={iconColor} />
            <Text variant="label" style={styles.message} numberOfLines={2}>
              {toast.message}
            </Text>
            {toast.actionLabel ? (
              <Pressable
                accessibilityLabel={toast.actionLabel}
                hitSlop={12}
                onPress={() => {
                  if (timer.current) clearTimeout(timer.current)
                  hide()
                  toast.onAction?.()
                }}
              >
                <Text variant="label" style={{ color: colors.accentText }}>
                  {toast.actionLabel}
                </Text>
              </Pressable>
            ) : null}
          </Animated.View>
        ) : null}
      </View>
    </ToastContext.Provider>
  )
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', left: spacing.md, right: spacing.md, alignItems: 'center' },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 2,
    maxWidth: 440,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 4,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  message: { flexShrink: 1 },
})
