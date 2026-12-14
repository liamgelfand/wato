import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, FlatList, StyleSheet, View, type ViewToken } from 'react-native'
import { router } from 'expo-router'
import { useScreenFocused } from '../../hooks/use-screen-focused'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ClipCard } from '../../components/feed/clip-card'
import { ShareSheet } from '../../components/feed/share-sheet'
import { Skeleton } from '../../components/ui/skeleton'
import { EmptyState } from '../../components/ui/empty-state'
import { useToast } from '../../components/ui/toast'
import { useTheme } from '../../theme/use-theme'
import { spacing } from '../../theme/layout'
import { haptic } from '../../theme/haptics'
import { loadFeed } from '../../mock/api'
import { MOCK_CLIPS, type MockClip } from '../../mock/clips'

const VIEWABILITY = { itemVisiblePercentThreshold: 70 }

function FeedSkeleton({ bottomInset }: { bottomInset: number }) {
  const { colors } = useTheme()
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.fill, { backgroundColor: colors.surface, padding: spacing.md, paddingTop: insets.top + spacing.sm }]}>
      <View style={styles.fill} />
      <Skeleton width={90} height={22} radius={11} />
      <Skeleton width="80%" height={34} style={{ marginTop: spacing.sm + 2 }} />
      <Skeleton width="55%" height={34} style={{ marginTop: spacing.sm }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md, marginBottom: bottomInset + spacing.sm }}>
        <Skeleton width={28} height={28} radius={14} />
        <Skeleton width={110} height={14} />
      </View>
    </View>
  )
}

export default function FeedScreen() {
  const { colors } = useTheme()
  const insets = useSafeAreaInsets()
  const toast = useToast()
  const focused = useScreenFocused()
  const [appActive, setAppActive] = useState(AppState.currentState === 'active')
  const [pageHeight, setPageHeight] = useState(0)
  const [activeIndex, setActiveIndex] = useState(0)
  const [muted, setMuted] = useState(true)
  const [clips, setClips] = useState<MockClip[] | null>(null)
  const [sharing, setSharing] = useState<MockClip | null>(null)
  const lastIndex = useRef(0)

  useEffect(() => {
    let cancelled = false
    loadFeed().then(() => {
      if (!cancelled) setClips(MOCK_CLIPS)
    })
    return () => {
      cancelled = true
    }
  }, [])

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
    }
  }).current

  const openDetail = useCallback((clip: MockClip) => router.push({ pathname: '/clip/[id]', params: { id: clip.id } }), [])
  const openComments = useCallback(
    (clip: MockClip) => toast.show({ message: `${clip.comments} comments — thread coming soon` }),
    [toast]
  )
  const toggleMute = useCallback(() => setMuted((m) => !m), [])

  if (!clips) return <FeedSkeleton bottomInset={spacing.md} />

  return (
    <View style={[styles.fill, { backgroundColor: colors.surface }]} onLayout={(e) => setPageHeight(e.nativeEvent.layout.height)}>
      {pageHeight > 0 ? (
        <FlatList
          data={clips}
          keyExtractor={(c) => c.id}
          pagingEnabled
          snapToInterval={pageHeight}
          snapToAlignment="start"
          decelerationRate="fast"
          showsVerticalScrollIndicator={false}
          disableIntervalMomentum
          getItemLayout={(_d, index) => ({ length: pageHeight, offset: pageHeight * index, index })}
          initialNumToRender={1}
          maxToRenderPerBatch={2}
          windowSize={3}
          removeClippedSubviews
          viewabilityConfig={VIEWABILITY}
          onViewableItemsChanged={onViewableItemsChanged}
          renderItem={({ item, index }) => (
            <ClipCard
              clip={item}
              height={pageHeight}
              active={index === activeIndex && focused && appActive}
              near={Math.abs(index - activeIndex) <= 1}
              muted={muted}
              onToggleMute={toggleMute}
              onOpenDetail={openDetail}
              onShare={setSharing}
              onComments={openComments}
              topInset={insets.top}
            />
          )}
          ListEmptyComponent={
            <EmptyState
              icon="videocam-outline"
              title="Nobody's posted yet"
              body="Start a dare and your group's clips show up here."
              actionLabel="Record a clip"
              onAction={() => router.push('/capture')}
            />
          }
        />
      ) : null}
      <ShareSheet clip={sharing} onClose={() => setSharing(null)} />
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
})
