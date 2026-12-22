import { router } from 'expo-router'
import { View } from 'react-native'
import { ScreenShell } from '../../components/screen-shell'
import { ErrorState, RowSkeletons } from '../../components/state-views'
import { Avatar } from '../../components/ui/avatar'
import { UserLink } from '../../components/people/user-link'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { EmptyState } from '../../components/ui/empty-state'
import { Pressable } from '../../components/ui/pressable'
import { Text } from '../../components/ui/text'
import { usePaged, useReloadOnFocus } from '../../hooks/use-resource'
import { useRealtime } from '../../hooks/use-realtime'
import { api } from '../../lib/auth/runtime'
import { spacing } from '../../theme/layout'

export default function MessagesScreen() {
  const list = usePaged((c) => api.dm.threads(c), [])
  useReloadOnFocus(list.reload)
  // A new message in any thread moves it to the top and bumps its unread count.
  useRealtime((e) => {
    if (e.type === 'dm.message') void list.reload()
  })

  return (
    <ScreenShell back title="Messages">
      {list.loading ? (
        <RowSkeletons count={4} />
      ) : list.error && !list.items.length ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.items.length ? (
        <EmptyState icon="chatbubble-outline" title="No messages yet" body="Message a friend from their profile." actionLabel="Find friends" onAction={() => router.push('/people')} />
      ) : (
        <View style={{ gap: spacing.xs }}>
          {list.items.map((t) => {
            const name = t.other.displayName || t.other.username
            return (
              <Pressable
                key={t.id}
                accessibilityLabel={`${name}, ${t.unreadCount} unread. ${t.lastMessage?.body ?? ''}`}
                onPress={() => router.push(`/messages/${t.id}` as never)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm }}
              >
                <UserLink user={t.other}>
                  <Avatar name={name} uri={t.other.avatarUrl} size={48} />
                </UserLink>
                <View style={{ flex: 1 }}>
                  <Text variant="label">{name}</Text>
                  <Text tone="textMuted" numberOfLines={1}>
                    {t.lastMessage?.body ?? ''}
                  </Text>
                </View>
                {t.unreadCount > 0 ? <Badge label={String(t.unreadCount)} /> : null}
              </Pressable>
            )
          })}
          {list.hasMore ? <Button label="Load more" variant="ghost" loading={list.loadingMore} onPress={list.loadMore} /> : null}
        </View>
      )}
    </ScreenShell>
  )
}
