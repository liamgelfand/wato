import { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated'
import { Icon, type IconName } from './icon'

type ReactionBurstProps = {
  icon: IconName
  color: string
  /** Change this value (e.g. a counter) to fire the burst. 0 = never fired. */
  trigger: number
  count?: number
  size?: number
}

// Fixed spread so bursts look the same every time and need no per-render randomness.
const SPREAD = [-46, -28, -12, 6, 22, 40, -36, 30]
const RISE = [120, 150, 104, 168, 132, 110, 140, 156]
const DELAY = [0, 40, 80, 20, 100, 60, 120, 140]

type ParticleProps = Pick<ReactionBurstProps, 'icon' | 'color' | 'trigger' | 'size'> & { i: number }

function Particle({ icon, color, trigger, size = 22, i }: ParticleProps) {
  const t = useSharedValue(0)

  useEffect(() => {
    if (trigger === 0) return
    t.value = 0
    t.value = withDelay(DELAY[i % DELAY.length], withTiming(1, { duration: 720, easing: Easing.out(Easing.cubic) }))
  }, [trigger, i, t])

  // transform + opacity only: stays on the UI thread and off the layout pass.
  const style = useAnimatedStyle(() => {
    const p = t.value
    return {
      opacity: p === 0 || p === 1 ? 0 : p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85,
      transform: [
        { translateX: SPREAD[i % SPREAD.length] * p },
        { translateY: -RISE[i % RISE.length] * p },
        { scale: 0.5 + 0.7 * Math.sin(Math.min(p * 2, 1) * (Math.PI / 2)) },
        { rotate: `${SPREAD[i % SPREAD.length] * 0.5 * p}deg` },
      ],
    }
  })

  return (
    <Animated.View style={[styles.particle, style]}>
      <Icon name={icon} size={size} color={color} />
    </Animated.View>
  )
}

/** Particles that float up from where it is placed. Decorative; hidden from screen readers. */
export function ReactionBurst({ icon, color, trigger, count = 7, size }: ReactionBurstProps) {
  const reduced = useReducedMotion()
  if (reduced) return null
  return (
    <View
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={styles.origin}
    >
      {Array.from({ length: count }).map((_, i) => (
        <Particle key={i} i={i} icon={icon} color={color} trigger={trigger} size={size} />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  origin: { position: 'absolute', width: 0, height: 0, alignItems: 'center', justifyContent: 'center' },
  particle: { position: 'absolute' },
})
