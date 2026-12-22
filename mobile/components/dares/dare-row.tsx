import { StyleSheet, View } from 'react-native'
import type { Dare } from '../../lib/api-v2/endpoints'
import { canAttempt, clipCountLabel, expiryLabel, isExpired } from '../../lib/dares/dare-view'
import { spacing } from '../../theme/layout'
import { Avatar } from '../ui/avatar'
import { UserLink } from '../people/user-link'
import { Button } from '../ui/button'
import { Card } from '../ui/card'
import { Pressable } from '../ui/pressable'
import { SwipeRow } from '../ui/swipe-row'
import { Text } from '../ui/text'

type Props = {
  dare: Dare
  /** Mine: show the cancel action instead of "I'll do it". */
  mine?: boolean
  busy?: boolean
  onOpen: (d: Dare) => void
  /** Go straight to the camera. Also the swipe-right action. */
  onFilm: (d: Dare) => void
  onCancel?: (d: Dare) => void
}

export function DareRow({ dare, mine, busy, onOpen, onFilm, onCancel }: Props) {
  const expired = isExpired(dare)
  const attemptable = canAttempt(dare) && !mine
  const giverName = dare.giver.displayName || dare.giver.username
  const status = dare.state === 'CANCELED' ? 'Canceled' : expired ? 'Expired' : expiryLabel(dare.expiresAt)

  const card = (
    <Pressable accessibilityRole="button" accessibilityLabel={dare.title} onPress={() => onOpen(dare)}>
      <Card style={styles.card}>
        <View style={styles.head}>
          <UserLink user={dare.giver}>
            <Avatar name={giverName} uri={dare.giver.avatarUrl} size={36} />
          </UserLink>
          <View style={styles.headText}>
            <UserLink user={dare.giver}>
              <Text variant="label" numberOfLines={1}>
                {giverName}
              </Text>
            </UserLink>
            <Text variant="caption" tone={expired ? 'danger' : 'textMuted'}>
              {status} · {clipCountLabel(dare.attemptCount)}
            </Text>
          </View>
        </View>
        <Text variant="subheading">{dare.title}</Text>
        <Text tone="textMuted" numberOfLines={3}>
          {dare.description}
        </Text>
        {attemptable ? (
          <View style={styles.actions}>
            <Button label="I'll do it" icon="videocam" disabled={busy} onPress={() => onFilm(dare)} />
          </View>
        ) : null}
        {mine && dare.state === 'OPEN' && !expired && onCancel ? (
          <View style={styles.actions}>
            <Button label="Cancel dare" variant="ghost" disabled={busy} onPress={() => onCancel(dare)} />
          </View>
        ) : null}
        {!mine && dare.myAttemptId ? (
          <Text variant="caption" tone="textMuted">
            You did this one.
          </Text>
        ) : null}
      </Card>
    </Pressable>
  )

  if (!attemptable || busy) return card
  return (
    <SwipeRow start={{ label: "I'll do it", icon: 'videocam', snapBack: true, onCommit: () => onFilm(dare) }}>{card}</SwipeRow>
  )
}

const styles = StyleSheet.create({
  card: { padding: spacing.md, gap: spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  headText: { flex: 1 },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
})
