import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AppState, FlatList, StyleSheet, View, useWindowDimensions, type ListViewToken as ViewToken } from 'react-native'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ClipCard } from '../../components/feed/clip-card'
import { useClipActions } from '../../components/feed/clip-actions'
import { UploadStatus } from '../../components/dares/upload-status'
import { useCurrentUser } from '../../components/auth/auth-provider'
import { ClipComments } from '../../components/social/clip-social'
import { Sheet } from '../../components/ui/sheet'
import { ErrorState } from '../../components/state-views'
import { Skeleton } from '../../components/ui/skeleton'
import { EmptyState } from '../../components/ui/empty-state'
import { useScreenFocused } from '../../hooks/use-screen-focused'
import type { Attempt } from '../../lib/api-v2/endpoints'
import { api } from '../../lib/auth/runtime'
import { feedAudio, useFeedMuted } from '../../lib/dares/feed-audio'
import { FeedController, shouldLoadMore } from '../../lib/dares/feed-state'
import { useTheme } from '../../theme/use-theme'
import { spacing } from '../../theme/layout'
import { tabBarInset } from '../../lib/tab-bar-metrics'
import { haptic } from '../../theme/haptics'

const VIEWABILITY = { itemVisiblePercentThreshold: 70 }

function FeedSkeleton() {
  const { colors } = useTheme()
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.fill, { backgroundColor: colors.surface, padding: spacing.md, paddingTop: insets.top + spacing.sm }]}>
      <View style={styles.fill} />
      <Skeleton width="80%" height={34} />
      <Skeleton width="55%" height={34} style={{ marginTop: spacing.sm }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md, marginBottom: spacing.sm }}>
        <Skeleton width={28} height={28} radius={14} />
        <Skeleton width={110} height={14} />
      </View>
    </View>
  )
}

export default function FeedScreen() {
  const { colors } = useTheme()
  const insets = useSafeAreaInsets()
  const me = useCurrentUser()
  const focused = useScreenFocused()
  const { height } = useWindowDimensions()
  const controller = useMemo(() => new FeedController<Attempt>((cursor) => api.feed.list('all', cursor)), [])
  const feed = useSyncExternalStore(controller.subscribe, controller.getState)
  const [appActive, setAppActive] = useState(AppState.currentState === 'active')
  const [pageHeight, setPageHeight] = useState(0)
  const [activeIndex, setActiveIndex] = useState(0)
  const muted = useFeedMuted()
  const [commentsFor, setCommentsFor] = useState<Attempt | null>(null)
  const lastIndex = useRef(0)
  const stateRef = useRef(feed)
  stateRef.current = feed

  const { handlers, sheets } = useClipActions({
    myUserId: me.id,
    onRemoved: (id) => controller.remove(id),
    onUpdated: (a) => controller.update(a.id, () => a),
  })

  useEffect(() => {
    void controller.refresh()
  }, [controller])

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setAppActive(s === 'active'))
    return () => sub.remove()
  }, [])

  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const first = viewableItems.find((v) => v.isViewable && v.index != null)
    if (first?.index != null && first.index !== lastIndex.current) {
      lastIndex.current = first.index
      setActiveIndex(first.index)
      haptic.select()
      if (shouldLoadMore(stateRef.current, first.index)) void controller.loadMore()
    }
  }).current

  const openDetail = useCallback((a: Attempt) => router.push({ pathname: '/clip/[id]', params: { id: a.id } }), [])
  const toggleMute = useCallback(() => feedAudio.toggle(), [])
  const openComments = useCallback((a: Attempt) => setCommentsFor(a), [])

  if (feed.status === 'loading') return <FeedSkeleton />
  if (feed.status === 'error') {
    return (
      <View style={[styles.fill, { backgroundColor: colors.surface, paddingTop: insets.top }]}>
        <ErrorState error={feed.error} onRetry={() => void controller.refresh()} />
      </View>
    )
  }

  return (
    <View style={[styles.fill, { backgroundColor: colors.surface }]} onLayout={(e) => setPageHeight(e.nativeEvent.layout.height)}>
      {pageHeight > 0 ? (
        <FlatList
          data={feed.items}
          keyExtractor={(a) => a.id}
          pagingEnabled
          snapToInterval={pageHeight}
          snapToAlignment="start"
          decelerationRate="fast"
          showsVerticalScrollIndicator={false}
          disableIntervalMomentum
          refreshing={feed.status === 'refreshing'}
          onRefresh={() => {
            lastIndex.current = 0
            setActiveIndex(0)
            void controller.refresh()
          }}
          onEndReached={() => void controller.loadMore()}
          onEndReachedThreshold={1}
          getItemLayout={(_d, index) => ({ length: pageHeight, offset: pageHeight * index, index })}
          initialNumToRender={1}
          maxToRenderPerBatch={2}
          windowSize={3}
          removeClippedSubviews
          viewabilityConfig={VIEWABILITY}
          onViewableItemsChanged={onViewableItemsChanged}
          renderItem={({ item, index }) => (
            <ClipCard
              attempt={item}
              height={pageHeight}
              active={index === activeIndex && focused && appActive}
              near={Math.abs(index - activeIndex) <= 1}
              muted={muted}
              onToggleMute={toggleMute}
              onOpenDetail={openDetail}
              onComments={openComments}
              onShare={handlers.onShare}
              onMore={handlers.onMore}
              onConfirm={item.dare.giver.id === me.id ? handlers.onConfirm : undefined}
              onDispute={item.dare.giver.id === me.id ? handlers.onDispute : undefined}
              topInset={insets.top}
              bottomInset={tabBarInset(insets.bottom)}
            />
          )}
          ListEmptyComponent={
            <View style={{ height: pageHeight, paddingTop: insets.top }}>
              <EmptyState
                icon="videocam-outline"
                title="Nobody's posted yet"
                body="Dare a friend or film a dare you've been given. Clips from your friends and groups show up here."
                actionLabel="See your dares"
                onAction={() => router.push('/explore')}
                secondaryLabel="New dare"
                onSecondary={() => router.push('/dare/new')}
              />
            </View>
          }
        />
      ) : null}
      <View pointerEvents="box-none" style={[styles.status, { top: insets.top + spacing.sm }]}>
        <UploadStatus />
      </View>
      <Sheet visible={!!commentsFor} onClose={() => setCommentsFor(null)} title="Comments">
        <View style={{ height: height * 0.5 }}>
          {commentsFor ? <ClipComments attemptId={commentsFor.id} myUserId={me.id} isClipOwner={commentsFor.user.id === me.id} /> : null}
        </View>
      </Sheet>
      {sheets}
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  status: { position: 'absolute', left: spacing.md, right: spacing.md },
})
