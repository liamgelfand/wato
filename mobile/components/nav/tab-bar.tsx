import { Platform, StyleSheet, View } from 'react-native'
import { BlurView } from 'expo-blur'
import type { BottomTabBarProps } from 'expo-router/build/layouts/Tabs'
import { router } from 'expo-router'
import Animated, { useAnimatedStyle, useReducedMotion, withSpring } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon, type IconName } from '../ui/icon'
import { Pressable } from '../ui/pressable'
import { Text } from '../ui/text'
import { useTheme } from '../../theme/use-theme'
import { MIN_TOUCH, TAB_BAR_HEIGHT, radii } from '../../theme/layout'
import { pressScale, springs } from '../../theme/motion'
import { haptic } from '../../theme/haptics'

type TabDef = { name: string; label: string; icon: IconName; iconActive: IconName }

// Order and visibility are explicit: any route not listed (messages, activity) is reachable
// by link but has no tab.
const TABS: (TabDef | 'capture')[] = [
  { name: 'index', label: 'Feed', icon: 'play-circle-outline', iconActive: 'play-circle' },
  { name: 'explore', label: 'Dares', icon: 'flash-outline', iconActive: 'flash' },
  'capture',
  { name: 'friends', label: 'Groups', icon: 'people-outline', iconActive: 'people' },
  { name: 'profile', label: 'You', icon: 'person-outline', iconActive: 'person' },
]

function TabItem({
  def,
  focused,
  onPress,
  onLongPress,
}: {
  def: TabDef
  focused: boolean
  onPress: () => void
  onLongPress?: () => void
}) {
  const { colors } = useTheme()
  const reduced = useReducedMotion()
  const color = focused ? colors.text : colors.textMuted

  // The accent tick above the active tab grows from the center.
  const tick = useAnimatedStyle(() => ({
    opacity: focused ? 1 : 0,
    transform: [{ scaleX: reduced ? (focused ? 1 : 0) : withSpring(focused ? 1 : 0, springs.snappy) }],
  }))

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={def.label}
      accessibilityState={{ selected: focused }}
      hapticOnPress="select"
      scaleTo={pressScale.tab}
      onPress={onPress}
      onLongPress={onLongPress}
      style={styles.item}
    >
      <Animated.View style={[styles.tick, { backgroundColor: colors.accent }, tick]} />
      <Icon name={focused ? def.iconActive : def.icon} size={25} color={color} />
      <Text variant="overline" allowFontScaling={false} style={[styles.label, { color: focused ? colors.text : colors.textMuted }]}>
        {def.label}
      </Text>
    </Pressable>
  )
}

export function TabBar({ state, emitter, navigateToTab }: BottomTabBarProps) {
  const { colors, isDark } = useTheme()
  const insets = useSafeAreaInsets()
  const activeName = state.routes[state.index]?.name

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: Platform.OS === 'ios' ? 'transparent' : colors.surface,
          borderTopColor: colors.borderSubtle,
          height: TAB_BAR_HEIGHT + insets.bottom,
          paddingBottom: insets.bottom,
        },
      ]}
      accessibilityRole="tablist"
    >
      {/* Blur is iOS-only: Android needs a BlurTargetView wrapping the screens, which is too invasive here. */}
      {Platform.OS === 'ios' ? (
        <>
          <BlurView
            pointerEvents="none"
            intensity={40}
            tint={isDark ? 'dark' : 'light'}
            style={StyleSheet.absoluteFill}
          />
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colors.glassTint }]} />
        </>
      ) : null}
      {TABS.map((def) => {
        if (def === 'capture') {
          return (
            <View key="capture" style={styles.item}>
              <Pressable
                accessibilityLabel="Record a clip"
                hapticOnPress="record"
                scaleTo={0.92}
                onPress={() => router.push('/capture')}
                style={[styles.capture, { backgroundColor: colors.accent }]}
              >
                <View style={[styles.captureRing, { borderColor: colors.onAccent }]}>
                  <View style={[styles.captureDot, { backgroundColor: colors.onAccent }]} />
                </View>
              </Pressable>
            </View>
          )
        }
        const focused = activeName === def.name
        const route = state.routes.find((r) => r.name === def.name)
        return (
          <TabItem
            key={def.name}
            def={def}
            focused={focused}
            onPress={() => {
              if (!route) return
              const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true })
              if (!focused && !event.defaultPrevented) navigateToTab(route.key)
            }}
            // Hidden entry to the design gallery (dev builds only).
            onLongPress={__DEV__ && def.name === 'profile' ? () => {
              haptic.warn()
              router.push('/gallery')
            } : undefined}
          />
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  item: {
    flex: 1,
    height: TAB_BAR_HEIGHT,
    minWidth: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  tick: { position: 'absolute', top: 0, width: 22, height: 3, borderBottomLeftRadius: 3, borderBottomRightRadius: 3 },
  label: { fontSize: 10, lineHeight: 12, letterSpacing: 0.6 },
  capture: {
    width: 56,
    height: 40,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  captureRing: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  captureDot: { width: 10, height: 10, borderRadius: 5 },
})
