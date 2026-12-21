import { useState } from 'react'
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
import { TAB_BAR_CLEARANCE } from '../../lib/tab-bar-metrics'
import { haptic } from '../../theme/haptics'
import { spacing } from '../../theme/layout'
import { duration } from '../../theme/motion'

type DareView = 'trending' | 'new' | 'invited' | 'mine'

const VIEWS: { key: DareView; label: string }[] = [
  { key: 'trending', label: 'Trending' },
  { key: 'new', label: 'New' },
  { key: 'invited', label: 'Invited' },
  { key: 'mine', label: 'Mine' },
]

const fetchView = (view: DareView, cursor?: string) =>
  view === 'trending'
    ? api.dares.list('open', cursor, 'active', 'trending')
    : view === 'new'
      ? api.dares.list('open', cursor, 'active', 'new')
      : view === 'invited'
        ? api.dares.list('received', cursor)
        : api.dares.list('sent', cursor)

export default function DaresTab() {
  const toast = useToast()
  const [view, setView] = useState<DareView>('trending')
  const [busyId, setBusyId] = useState<string | null>(null)
  const list = usePaged((cursor) => fetchView(view, cursor), [view])
  useReloadOnFocus(list.reload)

  const open = (dare: Dare) => router.push({ pathname: '/challenge/[id]', params: { id: dare.id } })
  const film = (dare: Dare) => router.push({ pathname: '/capture', params: { dareId: dare.id } })

  const cancel = async (dare: Dare) => {
    const ok = await confirm({
      title: 'Cancel this dare?',
      message: 'It will disappear for everyone.',
      confirmLabel: 'Cancel dare',
      destructive: true,
    })
    if (!ok) return
    setBusyId(dare.id)
    try {
      await api.dares.cancel(dare.id)
      haptic.warn()
      list.setItems((prev) => prev.filter((d) => d.id !== dare.id))
    } catch (e) {
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    } finally {
      setBusyId(null)
    }
  }

  const empty =
    view === 'mine' ? (
      <EmptyState
        icon="paper-plane-outline"
        title="You haven't posted a challenge"
        body="Post one for anyone to try. You can invite friends too."
        actionLabel="New dare"
        onAction={() => router.push('/dare/new')}
      />
    ) : view === 'invited' ? (
      <EmptyState icon="flash-outline" title="No invites" body="When someone invites you to a challenge it shows up here." />
    ) : (
      <EmptyState
        icon="flash-outline"
        title="No open challenges"
        body="Be the first: post one and anyone can take it on."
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
        {VIEWS.map((v) => (
          <Chip key={v.key} label={v.label} selected={view === v.key} onPress={() => setView(v.key)} />
        ))}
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
            <DareRow key={item.id} dare={item} mine={view === 'mine'} busy={busyId === item.id} onOpen={open} onFilm={film} onCancel={cancel} />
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
  tabs: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
})
