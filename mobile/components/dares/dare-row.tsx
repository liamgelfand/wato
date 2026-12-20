import { StyleSheet, View } from 'react-native'
import type { Dare } from '../../lib/api-v2/endpoints'
import { canFilm, canRespond, expiryLabel, isExpired, targetName } from '../../lib/dares/dare-view'
import { spacing } from '../../theme/layout'
import { Avatar } from '../ui/avatar'
import { Button } from '../ui/button'
import { Card } from '../ui/card'
import { SwipeRow } from '../ui/swipe-row'
import { Text } from '../ui/text'

type Props = {
  dare: Dare
  role: 'received' | 'sent'
  busy?: boolean
  onAccept: (d: Dare) => void
  onDecline: (d: Dare) => void
  onFilm: (d: Dare) => void
  onCancel: (d: Dare) => void
  /** Swipe right: accept (if needed) and go straight to capture. */
  onSwipeAccept?: (d: Dare) => void
  /** Swipe left: dismiss with undo. */
  onSwipeDismiss?: (d: Dare) => void
}

export function DareRow({ dare, role, busy, onAccept, onDecline, onFilm, onCancel, onSwipeAccept, onSwipeDismiss }: Props) {
  const expired = isExpired(dare)
  const who = role === 'received' ? dare.giver : dare.target.type === 'USER' ? dare.target.user : null
  const whoName = who ? who.displayName || who.username : targetName(dare)
  const status =
    dare.state === 'COMPLETED'
      ? 'Done'
      : dare.state === 'CANCELED'
        ? 'Canceled'
        : expired
          ? 'Expired'
          : expiryLabel(dare.expiresAt)

  const swipeable = role === 'received' && canRespond(dare) && !busy

  const card = (
    <Card style={styles.card}>
      <View style={styles.head}>
        <Avatar name={whoName} uri={who?.avatarUrl} size={36} />
        <View style={styles.headText}>
          <Text variant="label" numberOfLines={1}>
            {role === 'received' ? `From ${whoName}` : `To ${whoName}`}
          </Text>
          <Text variant="caption" tone={expired ? 'danger' : 'textMuted'}>
            {status}
            {dare.target.type === 'GROUP' && role === 'received' ? ` · ${dare.target.group.name}` : ''}
          </Text>
        </View>
      </View>
      <Text variant="subheading">{dare.title}</Text>
      <Text tone="textMuted" numberOfLines={3}>
        {dare.description}
      </Text>
      {role === 'received' && canRespond(dare) ? (
        <View style={styles.actions}>
          {dare.myResponse !== 'ACCEPTED' ? (
            <Button label="Accept" disabled={busy} onPress={() => onAccept(dare)} />
          ) : (
            <Button label="Film it" icon="videocam" onPress={() => onFilm(dare)} />
          )}
          {dare.myResponse !== 'DECLINED' ? (
            <Button label="Decline" variant="ghost" disabled={busy} onPress={() => onDecline(dare)} />
          ) : null}
        </View>
      ) : null}
      {role === 'received' && !canRespond(dare) && canFilm(dare) && dare.myAttemptId ? (
        <Text variant="caption" tone="textMuted">
          You've filmed this one.
        </Text>
      ) : null}
      {role === 'sent' && dare.state === 'OPEN' && !expired ? (
        <View style={styles.actions}>
          <Button label="Cancel dare" variant="ghost" disabled={busy} onPress={() => onCancel(dare)} />
        </View>
      ) : null}
      {role === 'sent' && dare.target.type === 'USER' && dare.targetResponse === 'ACCEPTED' && !expired ? (
        <Text variant="caption" tone="textMuted">
          Accepted
        </Text>
      ) : null}
    </Card>
  )

  if (!swipeable) return card
  return (
    <SwipeRow
      start={
        onSwipeAccept
          ? {
              label: dare.myResponse === 'ACCEPTED' ? 'Film it' : 'Accept & film',
              icon: 'videocam',
              snapBack: true,
              onCommit: () => onSwipeAccept(dare),
            }
          : undefined
      }
      end={
        onSwipeDismiss && dare.myResponse !== 'DECLINED'
          ? { label: 'Dismiss', icon: 'close-circle-outline', onCommit: () => onSwipeDismiss(dare) }
          : undefined
      }
    >
      {card}
    </SwipeRow>
  )
}

const styles = StyleSheet.create({
  card: { padding: spacing.md, gap: spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  headText: { flex: 1 },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
})
