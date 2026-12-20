import { StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import Animated, { FadeIn } from 'react-native-reanimated'
import { ScreenShell } from '../../components/screen-shell'
import { Tag } from '../../components/people/tag'
import { ErrorState, RowSkeletons } from '../../components/state-views'
import { Avatar } from '../../components/ui/avatar'
import { Button } from '../../components/ui/button'
import { useCardStyle } from '../../components/ui/card'
import { EmptyState } from '../../components/ui/empty-state'
import { IconButton } from '../../components/ui/icon-button'
import { Pressable } from '../../components/ui/pressable'
import { Text } from '../../components/ui/text'
import { usePaged, useReloadOnFocus } from '../../hooks/use-resource'
import { api } from '../../lib/auth/runtime'
import { TAB_BAR_CLEARANCE } from '../../lib/tab-bar-metrics'
import { radii, spacing } from '../../theme/layout'
import { duration } from '../../theme/motion'

/** The "Groups" tab: your groups, plus entry points to friends and invite codes. */
export default function GroupsTab() {
  const card = useCardStyle(radii.md)
  const list = usePaged((cursor) => api.groups.list(cursor), [])
  useReloadOnFocus(list.reload)

  return (
    <ScreenShell
      title="Groups"
      refreshing={list.loading && list.items.length > 0}
      onRefresh={list.reload}
      right={
        <View style={styles.actions}>
          <IconButton icon="chatbubble-outline" label="Messages" onPress={() => router.push('/messages' as never)} />
          <IconButton icon="people-outline" label="Friends" onPress={() => router.push('/people')} />
          <IconButton icon="add" label="Create a group" variant="filled" onPress={() => router.push('/groups/new')} />
        </View>
      }
    >
      {list.loading && list.items.length === 0 ? (
        <RowSkeletons />
      ) : list.error && list.items.length === 0 ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : list.items.length === 0 ? (
        <EmptyState
          icon="people-circle-outline"
          title="No groups yet"
          body="Start one for your crew, or join with an invite."
          actionLabel="Create a group"
          onAction={() => router.push('/groups/new')}
          secondaryLabel="Join with an invite"
          onSecondary={() => router.push('/groups/join')}
        />
      ) : (
        <Animated.View entering={FadeIn.duration(duration.base)} style={styles.list}>
          {list.items.map((g) => (
            <Pressable
              key={g.id}
              accessibilityLabel={`${g.name}, ${g.memberCount} members`}
              scaleTo={0.99}
              onPress={() => router.push(`/groups/${g.id}` as never)}
              style={[card, styles.row]}
            >
              <Avatar name={g.name} uri={g.avatarUrl} size={48} />
              <View style={styles.text}>
                <Text variant="bodyStrong" numberOfLines={1}>
                  {g.name}
                </Text>
                <Text variant="caption" tone="textMuted">
                  {g.memberCount} {g.memberCount === 1 ? 'member' : 'members'} · {g.campus.name}
                </Text>
              </View>
              {g.privacy === 'PUBLIC' ? <Tag label="Public" /> : null}
            </Pressable>
          ))}
          {list.hasMore ? <Button label="Load more" variant="ghost" loading={list.loadingMore} onPress={list.loadMore} /> : null}
          <Button label="Join with an invite" variant="ghost" onPress={() => router.push('/groups/join')} />
        </Animated.View>
      )}
      <View style={{ height: TAB_BAR_CLEARANCE }} />
    </ScreenShell>
  )
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: spacing.sm },
  list: { gap: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  text: { flex: 1, gap: 2 },
})
