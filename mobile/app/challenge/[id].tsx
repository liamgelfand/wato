import { StyleSheet, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { Avatar } from '../../components/ui/avatar'
import { UserLink } from '../../components/people/user-link'
import { Button } from '../../components/ui/button'
import { EmptyState } from '../../components/ui/empty-state'
import { Pressable } from '../../components/ui/pressable'
import { Skeleton } from '../../components/ui/skeleton'
import { Text } from '../../components/ui/text'
import { ScreenShell } from '../../components/screen-shell'
import { ErrorState } from '../../components/state-views'
import { UploadStatus } from '../../components/dares/upload-status'
import { usePaged, useReloadOnFocus, useResource } from '../../hooks/use-resource'
import { api } from '../../lib/auth/runtime'
import { canAttempt, clipCountLabel, expiryLabel, isExpired, targetName } from '../../lib/dares/dare-view'
import { MatchBadge } from '../../components/feed/match-badge'
import { spacing } from '../../theme/layout'

/** One open challenge: what it is, the clips people have posted, and a prominent "I'll do it". */
export default function ChallengeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const dare = useResource(() => api.dares.get(String(id)), [id])
  const clips = usePaged((cursor) => api.dares.attempts(String(id), cursor), [id])
  const reload = async () => {
    await Promise.all([dare.reload(), clips.reload()])
  }
  useReloadOnFocus(reload)
  const d = dare.data

  const film = () => router.push({ pathname: '/capture', params: { dareId: String(id) } })

  return (
    <ScreenShell
      back
      title="Challenge"
      onRefresh={reload}
      footer={d && canAttempt(d) ? <Button label="I'll do it" icon="videocam" size="lg" fullWidth onPress={film} /> : undefined}
    >
      {dare.loading && !d ? (
        <View style={styles.block}>
          <Skeleton width="70%" height={28} />
          <Skeleton width="100%" height={60} />
        </View>
      ) : !d ? (
        <ErrorState error={dare.error} onRetry={dare.reload} />
      ) : (
        <>
          <View style={styles.block}>
            <UserLink user={d.giver} style={styles.giver}>
              <Avatar name={d.giver.displayName || d.giver.username} uri={d.giver.avatarUrl} size={32} />
              <Text variant="label">{d.giver.displayName || d.giver.username}</Text>
            </UserLink>
            <Text variant="heading">{d.title}</Text>
            <Text tone="textMuted">{d.description}</Text>
            <Text variant="caption" tone={isExpired(d) ? 'danger' : 'textMuted'}>
              {isExpired(d) ? 'Expired' : d.state === 'CANCELED' ? 'Canceled' : expiryLabel(d.expiresAt)} · {clipCountLabel(d.attemptCount)}
              {d.invite ? ` · Invited ${targetName(d)}` : ''}
            </Text>
            {d.myAttemptId ? (
              <Text variant="caption" tone="textMuted">
                You did this one.
              </Text>
            ) : null}
          </View>
          <UploadStatus />
          <Text variant="label" tone="textMuted">
            Clips
          </Text>
          {clips.loading && !clips.items.length ? (
            <Skeleton width="100%" height={64} />
          ) : clips.error && !clips.items.length ? (
            <ErrorState error={clips.error} onRetry={clips.reload} />
          ) : !clips.items.length ? (
            <EmptyState icon="videocam-outline" title="No clips yet" body="Be the first to take this on." />
          ) : (
            <View style={styles.block}>
              {clips.items.map((a) => (
                <Pressable
                  key={a.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Watch ${a.user.username}'s clip`}
                  onPress={() => router.push({ pathname: '/clip/[id]', params: { id: a.id } })}
                  style={styles.clip}
                >
                  <UserLink user={a.user} style={styles.clipUser}>
                    <Avatar name={a.user.displayName || a.user.username} uri={a.user.avatarUrl} size={36} />
                    <Text style={styles.clipName} numberOfLines={1}>
                      {a.user.displayName || a.user.username}
                    </Text>
                  </UserLink>
                  {a.matchesChallenge ? <MatchBadge /> : null}
                  <Text tone="textMuted">Watch</Text>
                </Pressable>
              ))}
              {clips.hasMore ? (
                <Button label="Load more" variant="secondary" loading={clips.loadingMore} onPress={() => void clips.loadMore()} />
              ) : null}
            </View>
          )}
        </>
      )}
    </ScreenShell>
  )
}

const styles = StyleSheet.create({
  block: { gap: spacing.sm },
  giver: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  clip: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs },
  clipUser: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  clipName: { flex: 1 },
})
