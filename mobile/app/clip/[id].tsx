import { useState } from 'react'
import { View, useWindowDimensions } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useScreenFocused } from '../../hooks/use-screen-focused'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ClipCard } from '../../components/feed/clip-card'
import { ShareSheet } from '../../components/feed/share-sheet'
import { EmptyState } from '../../components/ui/empty-state'
import { useToast } from '../../components/ui/toast'
import { useTheme } from '../../theme/use-theme'
import { getClip } from '../../mock/clips'

export default function ClipDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { colors } = useTheme()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const focused = useScreenFocused()
  const toast = useToast()
  const [muted, setMuted] = useState(false)
  const [sharing, setSharing] = useState(false)
  const clip = getClip(id)

  if (!clip) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface, paddingTop: insets.top }}>
        <EmptyState
          icon="alert-circle-outline"
          title="Clip not found"
          body="It may have been removed by the person who posted it."
          actionLabel="Go back"
          onAction={() => router.back()}
        />
      </View>
    )
  }

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <ClipCard
        clip={clip}
        height={height}
        active={focused}
        near
        muted={muted}
        onToggleMute={() => setMuted((m) => !m)}
        onClose={() => router.back()}
        onShare={() => setSharing(true)}
        onComments={() => toast.show({ message: `${clip.comments} comments — thread coming soon` })}
        topInset={insets.top}
        bottomInset={insets.bottom}
      />
      <ShareSheet clip={sharing ? clip : null} onClose={() => setSharing(false)} />
    </View>
  )
}
