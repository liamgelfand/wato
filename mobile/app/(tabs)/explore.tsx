import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { DareRow } from '../../components/dares/dare-row'
import { UploadStatus } from '../../components/dares/upload-status'
import { ScreenShell } from '../../components/screen-shell'
import { ErrorState, RowSkeletons } from '../../components/state-views'
import { Button } from '../../components/ui/button'
import { Chip } from '../../components/ui/chip'
import { EmptyState } from '../../components/ui/empty-state'
import { useToast } from '../../components/ui/toast'
import { usePaged, useReloadOnFocus } from '../../hooks/use-resource'
import { describeError } from '../../lib/api-v2/errors'
import type { Dare } from '../../lib/api-v2/endpoints'
import { api } from '../../lib/auth/runtime'
import { confirm } from '../../lib/confirm'
import { haptic } from '../../theme/haptics'
import { TAB_BAR_HEIGHT, spacing } from '../../theme/layout'

type Role = 'received' | 'sent'

export default function DaresTab() {
  const toast = useToast()
  const insets = useSafeAreaInsets()
  const [role, setRole] = useState<Role>('received')
  const [busyId, setBusyId] = useState<string | null>(null)
  const list = usePaged((cursor) => api.dares.list(role, cursor), [role])
  useReloadOnFocus(list.reload)

  async function act(dare: Dare, run: () => Promise<void>) {
    setBusyId(dare.id)
    try {
      await run()
    } catch (e) {
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    } finally {
      setBusyId(null)
    }
  }

  const accept = (dare: Dare) =>
    act(dare, async () => {
      const next = await api.dares.accept(dare.id)
      haptic.react()
      list.setItems((prev) => prev.map((d) => (d.id === dare.id ? next : d)))
    })

  const decline = (dare: Dare) =>
    act(dare, async () => {
      // Private: nobody is told. The dare just leaves your active inbox.
      await api.dares.decline(dare.id)
      haptic.select()
      list.setItems((prev) => prev.filter((d) => d.id !== dare.id))
      toast.show({ message: 'Declined. Nobody is notified.' })
    })

  const cancel = async (dare: Dare) => {
    const ok = await confirm({
      title: 'Cancel this dare?',
      message: 'It will disappear for everyone.',
      confirmLabel: 'Cancel dare',
      destructive: true,
    })
    if (!ok) return
    await act(dare, async () => {
      await api.dares.cancel(dare.id)
      haptic.warn()
      list.setItems((prev) => prev.filter((d) => d.id !== dare.id))
    })
  }

  const film = (dare: Dare) => router.push({ pathname: '/capture', params: { dareId: dare.id } })

  const empty =
    role === 'received' ? (
      <EmptyState
        icon="flash-outline"
        title="No dares waiting"
        body="Nobody has dared you lately. Dare a friend and they'll owe you one."
        actionLabel="Dare someone"
        onAction={() => router.push('/dare/new')}
      />
    ) : (
      <EmptyState
        icon="paper-plane-outline"
        title="You haven't dared anyone"
        body="Pick a friend or a group and send them something they'll talk about."
        actionLabel="New dare"
        onAction={() => router.push('/dare/new')}
      />
    )

  return (
    <ScreenShell
      title="Dares"
      right={<Button label="New dare" icon="add" onPress={() => router.push('/dare/new')} />}
      refreshing={list.loading && !!list.items.length}
      onRefresh={list.reload}
    >
      <View style={styles.tabs}>
        <Chip label="Received" selected={role === 'received'} onPress={() => setRole('received')} />
        <Chip label="Sent" selected={role === 'sent'} onPress={() => setRole('sent')} />
      </View>
      <UploadStatus />
      {list.loading && !list.items.length ? (
        <RowSkeletons />
      ) : list.error && !list.items.length ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.items.length ? (
        empty
      ) : (
        <>
          {list.items.map((item) => (
            <DareRow
              key={item.id}
              dare={item}
              role={role}
              busy={busyId === item.id}
              onAccept={accept}
              onDecline={decline}
              onFilm={film}
              onCancel={cancel}
            />
          ))}
          {list.hasMore ? (
            <Button label="Load more" variant="secondary" loading={list.loadingMore} onPress={() => void list.loadMore()} />
          ) : null}
        </>
      )}
      <View style={{ height: TAB_BAR_HEIGHT + insets.bottom }} />
    </ScreenShell>
  )
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', gap: spacing.sm },
})
