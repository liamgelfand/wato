import { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import Animated, { FadeIn } from 'react-native-reanimated'
import type { DmThread, Group } from '../../lib/api-v2/endpoints'
import { ScreenShell } from '../../components/screen-shell'
import { ErrorState, RowSkeletons } from '../../components/state-views'
import { UserLink } from '../../components/people/user-link'
import { Avatar } from '../../components/ui/avatar'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { useCardStyle } from '../../components/ui/card'
import { Chip } from '../../components/ui/chip'
import { EmptyState } from '../../components/ui/empty-state'
import { IconButton } from '../../components/ui/icon-button'
import { Pressable } from '../../components/ui/pressable'
import { Sheet } from '../../components/ui/sheet'
import { Text } from '../../components/ui/text'
import { useRealtime } from '../../hooks/use-realtime'
import { usePaged, useReloadOnFocus } from '../../hooks/use-resource'
import { api } from '../../lib/auth/runtime'
import { TAB_BAR_CLEARANCE } from '../../lib/tab-bar-metrics'
import { radii, spacing } from '../../theme/layout'
import { duration } from '../../theme/motion'

type Filter = 'all' | 'direct' | 'groups'
type Convo =
  | { kind: 'dm'; id: string; at: string; thread: DmThread }
  | { kind: 'group'; id: string; at: string; group: Group }

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'direct', label: 'Direct' },
  { key: 'groups', label: 'Groups' },
]

/** The "Chats" tab: direct messages and groups in one list, newest first. */
export default function ChatsTab() {
  const card = useCardStyle(radii.md)
  const [filter, setFilter] = useState<Filter>('all')
  const [creating, setCreating] = useState(false)
  const threads = usePaged((c) => api.dm.threads(c), [])
  const groups = usePaged((c) => api.groups.list(c), [])
  const reload = async () => {
    await Promise.all([threads.reload(), groups.reload()])
  }
  useReloadOnFocus(reload)
  // A new message in any thread moves it to the top and bumps its unread count.
  useRealtime((e) => {
    if (e.type === 'dm.message') void threads.reload()
  })

  const showDm = filter !== 'groups'
  const showGroups = filter !== 'direct'
  const items = useMemo(() => {
    const all: Convo[] = []
    if (showDm) for (const t of threads.items) all.push({ kind: 'dm', id: t.id, at: t.lastMessageAt, thread: t })
    // Groups have no message activity yet, so they sort by when they were created.
    if (showGroups) for (const g of groups.items) all.push({ kind: 'group', id: g.id, at: g.createdAt, group: g })
    all.sort((a, b) => b.at.localeCompare(a.at))
    // Sources page independently, so only show rows down to the oldest loaded row of each source that has
    // more pages. A later page then always lands below what is on screen instead of jumping into the middle.
    let cutoff = ''
    for (const [more, list] of [[threads.hasMore, showDm ? all.filter((c) => c.kind === 'dm') : []], [groups.hasMore, showGroups ? all.filter((c) => c.kind === 'group') : []]] as const) {
      const oldest = list[list.length - 1]?.at
      if (more && oldest && oldest > cutoff) cutoff = oldest
    }
    return cutoff ? all.filter((c) => c.at >= cutoff) : all
  }, [threads.items, threads.hasMore, groups.items, groups.hasMore, showDm, showGroups])

  const sources = [showDm ? threads : null, showGroups ? groups : null].filter((s) => s !== null)
  const loading = sources.some((s) => s.loading && s.items.length === 0)
  const error = sources.find((s) => s.error && s.items.length === 0)?.error
  const hasMore = sources.some((s) => s.hasMore)
  const loadingMore = sources.some((s) => s.loadingMore)
  const loadMore = () => sources.forEach((s) => s.hasMore && s.loadMore())

  const go = (path: string) => {
    setCreating(false)
    router.push(path as never)
  }

  return (
    <ScreenShell
      title="Chats"
      refreshing={sources.some((s) => s.loading && s.items.length > 0)}
      onRefresh={reload}
      right={
        <View style={styles.actions}>
          <IconButton icon="people-outline" label="Friends" onPress={() => router.push('/people')} />
          <IconButton icon="add" label="New" variant="filled" onPress={() => setCreating(true)} />
        </View>
      }
    >
      <View style={styles.chips} accessibilityRole="tablist">
        {FILTERS.map((f) => (
          <Chip key={f.key} label={f.label} selected={filter === f.key} onPress={() => setFilter(f.key)} />
        ))}
      </View>
      {loading ? (
        <RowSkeletons />
      ) : error && items.length === 0 ? (
        <ErrorState error={error} onRetry={reload} />
      ) : items.length === 0 ? (
        <EmptyState
          icon="chatbubble-outline"
          title={filter === 'direct' ? 'No messages yet' : filter === 'groups' ? 'No groups yet' : 'No chats yet'}
          body="Message a friend, start a group for your crew, or join one with an invite."
          actionLabel="New"
          onAction={() => setCreating(true)}
        />
      ) : (
        <Animated.View entering={FadeIn.duration(duration.base)} style={styles.list}>
          {items.map((c) => {
            if (c.kind === 'dm') {
              const t = c.thread
              const name = t.other.displayName || t.other.username
              return (
                <Pressable
                  key={`dm:${c.id}`}
                  accessibilityLabel={`${name}, ${t.unreadCount} unread. ${t.lastMessage?.body ?? ''}`}
                  scaleTo={0.99}
                  onPress={() => router.push(`/messages/${t.id}` as never)}
                  style={[card, styles.row]}
                >
                  <UserLink user={t.other}>
                    <Avatar name={name} uri={t.other.avatarUrl} size={48} />
                  </UserLink>
                  <View style={styles.text}>
                    <Text variant="bodyStrong" numberOfLines={1}>
                      {name}
                    </Text>
                    <Text variant="caption" tone="textMuted" numberOfLines={1}>
                      {t.lastMessage?.body ?? ''}
                    </Text>
                  </View>
                  {t.unreadCount > 0 ? <Badge /> : null}
                </Pressable>
              )
            }
            const g = c.group
            return (
              <Pressable
                key={`group:${c.id}`}
                accessibilityLabel={`${g.name}, group, ${g.memberCount} members`}
                scaleTo={0.99}
                onPress={() => router.push(`/groups/${g.id}` as never)}
                style={[card, styles.row]}
              >
                <Avatar name={g.name} uri={g.avatarUrl} size={48} />
                <View style={styles.text}>
                  <Text variant="bodyStrong" numberOfLines={1}>
                    {g.name}
                  </Text>
                  <Text variant="caption" tone="textMuted" numberOfLines={1}>
                    Group · {g.memberCount} {g.memberCount === 1 ? 'member' : 'members'}
                  </Text>
                </View>
              </Pressable>
            )
          })}
          {hasMore ? <Button label="Load more" variant="ghost" loading={loadingMore} onPress={loadMore} /> : null}
        </Animated.View>
      )}
      <View style={{ height: TAB_BAR_CLEARANCE }} />

      <Sheet visible={creating} onClose={() => setCreating(false)} title="New">
        <View style={styles.list}>
          <Button label="New message" variant="secondary" onPress={() => go('/people')} />
          <Button label="New group" variant="secondary" onPress={() => go('/groups/new')} />
          <Button label="Join group with a code" variant="secondary" onPress={() => go('/groups/join')} />
        </View>
      </Sheet>
    </ScreenShell>
  )
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: spacing.sm },
  chips: { flexDirection: 'row', gap: spacing.sm },
  list: { gap: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  text: { flex: 1, gap: 2 },
})
