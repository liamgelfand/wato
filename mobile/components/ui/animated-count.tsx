import { useEffect, useRef, type ComponentProps } from 'react'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated'
import { springs, timing } from '../../theme/motion'
import { Text } from './text'

type Props = ComponentProps<typeof Text> & { value: number; format?: (n: number) => string }

/** Count that pops (scale, no layout change) when it goes up and dips when it goes down. Skips the first render. */
export function AnimatedCount({ value, format = String, style, ...rest }: Props) {
  const reduced = useReducedMotion()
  const scale = useSharedValue(1)
  const prev = useRef(value)

  useEffect(() => {
    if (prev.current === value) return
    const up = value > prev.current
    prev.current = value
    if (reduced) return
    scale.value = withSequence(withTiming(up ? 1.3 : 0.85, timing.fast), withSpring(1, springs.bouncy))
  }, [value, reduced, scale])

  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
  return (
    <Animated.View style={animated}>
      <Text style={style} {...rest}>
        {format(value)}
      </Text>
    </Animated.View>
  )
}
