import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withSpring } from 'react-native-reanimated'
import { useTheme } from '../../theme/use-theme'
import { MIN_TOUCH, radii, spacing } from '../../theme/layout'
import { pressScale, springs } from '../../theme/motion'
import { Icon, type IconName } from './icon'
import { Pressable } from './pressable'
import { ReactionBurst } from './reaction-burst'
import { AnimatedCount } from './animated-count'
import { Text } from './text'

export type ReactionKind = 'fire' | 'dead' | 'wow' | 'w'

type ReactionDef = { kind: ReactionKind; label: string; icon: IconName; iconOutline: IconName }

export const REACTIONS: ReactionDef[] = [
  { kind: 'fire', label: 'Fire', icon: 'flame', iconOutline: 'flame-outline' },
  { kind: 'dead', label: 'Dead', icon: 'skull', iconOutline: 'skull-outline' },
  { kind: 'wow', label: 'No way', icon: 'eye', iconOutline: 'eye-outline' },
  { kind: 'w', label: 'W', icon: 'trophy', iconOutline: 'trophy-outline' },
]

export type ReactionCounts = Record<ReactionKind, number>
export type ReactionState = { counts: ReactionCounts; mine: ReactionKind | null }

type ReactionBarProps = {
  state: ReactionState
  /** Called optimistically: parent updates state first, then syncs with the server. */
  onReact: (kind: ReactionKind) => void
  orientation?: 'vertical' | 'horizontal'
  /** `video`: white icons, no chrome, for floating over video. */
  tone?: 'video' | 'surface'
}

/** Pure reducer so the optimistic update is testable and shared by every screen. */
export function applyReaction(state: ReactionState, kind: ReactionKind): ReactionState {
  const counts = { ...state.counts }
  if (state.mine === kind) {
    counts[kind] = Math.max(0, counts[kind] - 1)
    return { counts, mine: null }
  }
  if (state.mine) counts[state.mine] = Math.max(0, counts[state.mine] - 1)
  counts[kind] += 1
  return { counts, mine: kind }
}

export function formatCount(n: number) {
  if (n < 1000) return String(n)
  if (n < 10000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return `${Math.round(n / 1000)}k`
}

function ReactionButton({
  def,
  count,
  active,
  tone,
  onPress,
}: {
  def: ReactionDef
  count: number
  active: boolean
  tone: 'video' | 'surface'
  onPress: () => void
}) {
  const { colors } = useTheme()
  const reduced = useReducedMotion()
  const pop = useSharedValue(1)
  const [burst, setBurst] = useState(0)

  const iconStyle = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }))
  const idle = tone === 'video' ? colors.onVideo : colors.textMuted
  const color = active ? colors.accent : idle
  const textColor = tone === 'video' ? colors.onVideo : active ? colors.accentText : colors.textMuted

  return (
    <Pressable
      accessibilityLabel={`${def.label}, ${count}`}
      accessibilityState={{ selected: active }}
      accessibilityHint={active ? 'Double tap to remove your reaction' : 'Double tap to react'}
      hapticOnPress="react"
      scaleTo={pressScale.icon}
      onPress={() => {
        if (!active) {
          setBurst((n) => n + 1)
          if (!reduced) pop.value = withSequence(withSpring(1.35, springs.bouncy), withSpring(1, springs.snappy))
        }
        onPress()
      }}
      style={styles.button}
    >
      <View style={styles.iconBox}>
        <Animated.View style={iconStyle}>
          <Icon name={active ? def.icon : def.iconOutline} size={28} color={color} />
        </Animated.View>
        <ReactionBurst icon={def.icon} color={colors.accent} trigger={burst} />
      </View>
      <AnimatedCount
        value={count}
        format={formatCount}
        variant="stat"
        style={[{ color: textColor }, tone === 'video' && styles.shadowText]}
        accessibilityElementsHidden
      />
    </Pressable>
  )
}

export function ReactionBar({ state, onReact, orientation = 'vertical', tone = 'surface' }: ReactionBarProps) {
  return (
    <View style={orientation === 'vertical' ? styles.vertical : styles.horizontal} accessibilityRole="toolbar">
      {REACTIONS.map((def) => (
        <ReactionButton
          key={def.kind}
          def={def}
          count={state.counts[def.kind]}
          active={state.mine === def.kind}
          tone={tone}
          onPress={() => onReact(def.kind)}
        />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  vertical: { alignItems: 'center', gap: spacing.sm },
  horizontal: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  button: {
    minWidth: MIN_TOUCH + 4,
    minHeight: MIN_TOUCH + 12,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  iconBox: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  shadowText: { textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4, textShadowOffset: { width: 0, height: 1 } },
})
