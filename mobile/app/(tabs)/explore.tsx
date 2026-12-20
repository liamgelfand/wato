import { useCallback, useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import Animated, { FadeIn } from 'react-native-reanimated'
import { DareRow } from '../../components/dares/dare-row'
import { UploadStatus } from '../../components/dares/upload-status'
import { ScreenShell } from '../../components/screen-shell'
import { DareSkeletons, ErrorState } from '../../components/state-views'
import { Button } from '../../components/ui/button'
import { Chip } from '../../components/ui/chip'
import { EmptyState } from '../../components/ui/empty-state'
import { useToast } from '../../components/ui/toast'
import { usePaged, useReloadOnFocus } from '../../hooks/use-resource'
import { describeError } from '../../lib/api-v2/errors'
import type { Dare } from '../../lib/api-v2/endpoints'
import { api } from '../../lib/auth/runtime'
import { confirm } from '../../lib/confirm'
import { scheduleUndoable, type UndoHandle } from '../../lib/gestures/undo'
import { TAB_BAR_CLEARANCE } from '../../lib/tab-bar-metrics'
import { haptic } from '../../theme/haptics'
import { spacing } from '../../theme/layout'
import { duration } from '../../theme/motion'

type Role = 'received' | 'sent'

function insertAt<T>(items: T[], item: T, index: number): T[] {
  const next = items.slice()
  next.splice(Math.min(Math.max(index, 0), next.length), 0, item)
  return next
}

export default function DaresTab() {
  const toast = useToast()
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

  /** Swipe right: accept if needed, then jump straight into capture. */
  const swipeAccept = async (dare: Dare) => {
    if (dare.myResponse === 'ACCEPTED') return film(dare)
    setBusyId(dare.id)
    try {
      const next = await api.dares.accept(dare.id)
      list.setItems((prev) => prev.map((d) => (d.id === dare.id ? next : d)))
      film(next)
    } catch (e) {
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    } finally {
      setBusyId(null)
    }
  }

  // Swipe left: the row leaves now, the decline is sent once the undo window closes.
  const pending = useRef(new Set<UndoHandle>())
  const roleRef = useRef(role)
  roleRef.current = role
  useEffect(() => {
    const open = pending.current
    // Switching role (or leaving) commits what is pending, so a restore can never land in the other role's list.
    return () => open.forEach((h) => h.flush())
  }, [role])

  const swipeDismiss = useCallback(
    (dare: Dare) => {
      const index = list.items.findIndex((d) => d.id === dare.id)
      const dismissedIn = role
      const restore = () => {
        if (roleRef.current !== dismissedIn) return
        list.setItems((prev) => (prev.some((d) => d.id === dare.id) ? prev : insertAt(prev, dare, index)))
      }
      list.setItems((prev) => prev.filter((d) => d.id !== dare.id))
      const handle: UndoHandle = scheduleUndoable(
        async () => {
          pending.current.delete(handle)
          try {
            await api.dares.decline(dare.id)
          } catch (e) {
            restore()
            haptic.error()
            toast.show({ message: describeError(e), tone: 'error' })
          }
        },
        restore,
      )
      pending.current.add(handle)
      toast.show({
        message: 'Dare dismissed. Nobody is notified.',
        actionLabel: 'Undo',
        durationMs: 4500,
        onAction: () => {
          if (handle.undo()) {
            pending.current.delete(handle)
            haptic.select()
          }
        },
      })
    },
    [list, toast, role],
  )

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
      busy={list.loading && !!list.items.length}
      onRefresh={list.reload}
    >
      <View style={styles.tabs}>
        <Chip label="Received" selected={role === 'received'} onPress={() => setRole('received')} />
        <Chip label="Sent" selected={role === 'sent'} onPress={() => setRole('sent')} />
      </View>
      <UploadStatus />
      {list.loading && !list.items.length ? (
        <DareSkeletons />
      ) : list.error && !list.items.length ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.items.length ? (
        empty
      ) : (
        <Animated.View entering={FadeIn.duration(duration.base)} style={styles.list}>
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
              onSwipeAccept={swipeAccept}
              onSwipeDismiss={swipeDismiss}
            />
          ))}
          {list.hasMore ? (
            <Button label="Load more" variant="secondary" loading={list.loadingMore} onPress={() => void list.loadMore()} />
          ) : null}
        </Animated.View>
      )}
      <View style={{ height: TAB_BAR_CLEARANCE }} />
    </ScreenShell>
  )
}

const styles = StyleSheet.create({
  list: { gap: spacing.md },
  tabs: { flexDirection: 'row', gap: spacing.sm },
})
