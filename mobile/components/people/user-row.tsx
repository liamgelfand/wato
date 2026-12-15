import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import type { PublicUser } from '../../lib/api-v2/endpoints'
import { radii, spacing } from '../../theme/layout'
import { Avatar } from '../ui/avatar'
import { Card } from '../ui/card'
import { Pressable } from '../ui/pressable'
import { Text } from '../ui/text'

type Props = {
  user: PublicUser
  subtitle?: string
  /** Trailing actions (buttons). */
  actions?: ReactNode
  /** Tapping the row opens the profile. Default true. */
  link?: boolean
}

export function UserRow({ user, subtitle, actions, link = true }: Props) {
  const name = user.displayName || user.username
  return (
    <Card radius={radii.md} style={styles.row}>
      <Pressable
        accessibilityLabel={`${name}, @${user.username}`}
        disabled={!link}
        onPress={() => router.push(`/user/${encodeURIComponent(user.username)}` as never)}
        style={styles.main}
        scaleTo={0.99}
      >
        <Avatar name={name} uri={user.avatarUrl} size={44} />
        <View style={styles.text}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {name}
          </Text>
          <Text variant="caption" tone="textMuted" numberOfLines={1}>
            {subtitle ?? `@${user.username}`}
          </Text>
        </View>
      </Pressable>
      {actions ? <View style={styles.actions}>{actions}</View> : null}
    </Card>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  text: { flex: 1, gap: 2 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
})
