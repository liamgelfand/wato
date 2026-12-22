import { StyleSheet, View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { UserRow } from '../../../components/people/user-row'
import { ScreenShell } from '../../../components/screen-shell'
import { ErrorState } from '../../../components/state-views'
import { Button } from '../../../components/ui/button'
import { Skeleton } from '../../../components/ui/skeleton'
import { Text } from '../../../components/ui/text'
import { useToast } from '../../../components/ui/toast'
import { usePaged } from '../../../hooks/use-resource'
import { describeError } from '../../../lib/api-v2/errors'
import { api } from '../../../lib/auth/runtime'
import { haptic } from '../../../theme/haptics'
import { spacing } from '../../../theme/layout'

/** Paged followers / following list. Each row opens that profile and has its own follow button. */
export default function FollowsScreen() {
  const { username, kind } = useLocalSearchParams<{ username: string; kind?: string }>()
  const isFollowers = kind !== 'following'
  const toast = useToast()
  const list = usePaged(
    (cursor) => (isFollowers ? api.users.followers(String(username), cursor) : api.users.following(String(username), cursor)),
    [username, isFollowers],
  )

  async function toggle(index: number) {
    const entry = list.items[index]
    if (!entry) return
    const was = entry.isFollowing
    list.setItems((items) => items.map((e) => (e.user.id === entry.user.id ? { ...e, isFollowing: !was } : e)))
    try {
      if (was) await api.users.unfollow(entry.user.username)
      else await api.users.follow(entry.user.username)
      haptic.select()
    } catch (e) {
      list.setItems((items) => items.map((x) => (x.user.id === entry.user.id ? { ...x, isFollowing: was } : x)))
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    }
  }

  return (
    <ScreenShell back title={isFollowers ? 'Followers' : 'Following'} subtitle={`@${username}`}>
      {list.loading && !list.items.length ? (
        <View style={styles.list}>
          <Skeleton width="100%" height={56} />
          <Skeleton width="100%" height={56} />
          <Skeleton width="100%" height={56} />
        </View>
      ) : list.error && !list.items.length ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : list.items.length === 0 ? (
        <Text tone="textMuted">{isFollowers ? 'No followers yet.' : 'Not following anyone yet.'}</Text>
      ) : (
        <View style={styles.list}>
          {list.items.map((e, i) => (
            <UserRow
              key={e.user.id}
              user={e.user}
              actions={
                e.isSelf ? undefined : (
                  <Button label={e.isFollowing ? 'Following' : 'Follow'} variant={e.isFollowing ? 'secondary' : 'primary'} onPress={() => void toggle(i)} />
                )
              }
            />
          ))}
          {list.hasMore ? <Button label="Load more" variant="secondary" loading={list.loadingMore} onPress={() => void list.loadMore()} /> : null}
        </View>
      )}
    </ScreenShell>
  )
}

const styles = StyleSheet.create({
  list: { gap: spacing.sm },
})
