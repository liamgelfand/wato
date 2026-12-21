import { StyleSheet, View } from 'react-native'
import { radii, spacing } from '../../theme/layout'
import { useTheme } from '../../theme/use-theme'
import { Icon } from '../ui/icon'
import { Text } from '../ui/text'

/** Soft AI hint; callers render it only when the attempt `matchesChallenge`. */
export function MatchBadge() {
  const { colors } = useTheme()
  return (
    <View accessible accessibilityLabel="Looks like it matches the challenge" style={[styles.badge, { backgroundColor: colors.accentSubtle }]}>
      <Icon name="checkmark-circle" size={14} color={colors.success} />
      <Text variant="label" tone="text">
        Matches
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  badge: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, alignSelf: 'flex-start', paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radii.full },
})
