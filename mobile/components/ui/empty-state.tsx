import { StyleSheet, View } from 'react-native'
import { useTheme } from '../../theme/use-theme'
import { radii, spacing } from '../../theme/layout'
import { Button } from './button'
import { Icon, type IconName } from './icon'
import { Text } from './text'

type EmptyStateProps = {
  icon: IconName
  title: string
  body?: string
  actionLabel?: string
  onAction?: () => void
  secondaryLabel?: string
  onSecondary?: () => void
}

// Left-aligned on purpose: reads like a note to the user, not a poster.
export function EmptyState({ icon, title, body, actionLabel, onAction, secondaryLabel, onSecondary }: EmptyStateProps) {
  const { colors } = useTheme()
  return (
    <View style={styles.wrap}>
      <View style={[styles.mark, { backgroundColor: colors.surfaceRaised, borderColor: colors.borderCard }]}>
        <Icon name={icon} size={26} color={colors.accentText} />
      </View>
      <Text variant="title">{title}</Text>
      {body ? (
        <Text tone="textMuted" style={styles.body}>
          {body}
        </Text>
      ) : null}
      <View style={styles.actions}>
        {actionLabel && onAction ? <Button label={actionLabel} onPress={onAction} /> : null}
        {secondaryLabel && onSecondary ? <Button label={secondaryLabel} variant="ghost" onPress={onSecondary} /> : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { flex: 1, justifyContent: 'center', padding: spacing.lg, gap: spacing.sm + 2 },
  mark: {
    width: 56,
    height: 56,
    borderRadius: radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  body: { maxWidth: 320 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md },
})
