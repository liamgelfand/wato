import { View } from 'react-native'
import { ScreenShell } from '../../components/screen-shell'
import { UserRow } from '../../components/people/user-row'
import { ErrorState, RowSkeletons } from '../../components/state-views'
import { Button } from '../../components/ui/button'
import { EmptyState } from '../../components/ui/empty-state'
import { useToast } from '../../components/ui/toast'
import { usePaged } from '../../hooks/use-resource'
import { describeError } from '../../lib/api-v2/errors'
import { api } from '../../lib/auth/runtime'
import { haptic } from '../../theme/haptics'
import { spacing } from '../../theme/layout'

export default function BlockedScreen() {
  const toast = useToast()
  const list = usePaged((c) => api.blocks.list(c), [])

  async function unblock(userId: string) {
    const before = list.items
    list.setItems((prev) => prev.filter((b) => b.user.id !== userId))
    try {
      await api.blocks.unblock(userId)
      haptic.select()
    } catch (e) {
      list.setItems(() => before)
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    }
  }

  return (
    <ScreenShell back title="Blocked">
      {list.loading ? (
        <RowSkeletons count={3} />
      ) : list.error && !list.items.length ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.items.length ? (
        <EmptyState icon="ban-outline" title="No one blocked" body="People you block can't see you or find you." />
      ) : (
        <View style={{ gap: spacing.md }}>
          {list.items.map((b) => (
            <UserRow
              key={b.user.id}
              user={b.user}
              link={false}
              actions={<Button label="Unblock" variant="secondary" onPress={() => unblock(b.user.id)} />}
            />
          ))}
          {list.hasMore ? <Button label="Load more" variant="ghost" loading={list.loadingMore} onPress={list.loadMore} /> : null}
        </View>
      )}
    </ScreenShell>
  )
}
