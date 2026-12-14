import { useState } from 'react'
import { View, useWindowDimensions } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useCurrentUser } from '../../components/auth/auth-provider'
import { ClipCard } from '../../components/feed/clip-card'
import { useClipActions } from '../../components/feed/clip-actions'
import { ErrorState } from '../../components/state-views'
import { EmptyState } from '../../components/ui/empty-state'
import { Skeleton } from '../../components/ui/skeleton'
import { useResource } from '../../hooks/use-resource'
import { useScreenFocused } from '../../hooks/use-screen-focused'
import { isApiError } from '../../lib/api-v2/errors'
import { api } from '../../lib/auth/runtime'
import { useTheme } from '../../theme/use-theme'

export default function ClipDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { colors } = useTheme()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const focused = useScreenFocused()
  const me = useCurrentUser()
  const [muted, setMuted] = useState(false)
  const clip = useResource(() => api.attempts.get(String(id)), [id])
  const { handlers, sheets } = useClipActions({
    myUserId: me.id,
    onRemoved: () => router.back(),
    onUpdated: (a) => clip.setData(() => a),
  })
  const a = clip.data

  if (clip.loading && !a) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface, padding: 24, paddingTop: insets.top + 24, justifyContent: 'flex-end', gap: 12 }}>
        <Skeleton width="70%" height={30} />
        <Skeleton width={120} height={16} />
      </View>
    )
  }

  if (!a || !a.clip.playback) {
    const missing = isApiError(clip.error) && clip.error.status === 404
    const processing = !!a && a.clip.status !== 'READY'
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface, paddingTop: insets.top }}>
        {clip.error && !missing ? (
          <ErrorState error={clip.error} onRetry={clip.reload} />
        ) : (
          <EmptyState
            icon={processing ? 'hourglass-outline' : 'alert-circle-outline'}
            title={processing ? 'Still processing' : 'Clip not found'}
            body={processing ? 'This clip will be watchable in a moment.' : 'It may have been removed, or you may not be able to see it.'}
            actionLabel={processing ? 'Check again' : 'Go back'}
            onAction={processing ? clip.reload : () => router.back()}
            secondaryLabel={processing ? 'Go back' : undefined}
            onSecondary={processing ? () => router.back() : undefined}
          />
        )}
      </View>
    )
  }

  const isGiver = a.dare.giver.id === me.id
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <ClipCard
        attempt={a}
        height={height}
        active={focused}
        near
        muted={muted}
        onToggleMute={() => setMuted((m) => !m)}
        onClose={() => router.back()}
        onShare={handlers.onShare}
        onMore={handlers.onMore}
        onConfirm={isGiver ? handlers.onConfirm : undefined}
        onDispute={isGiver ? handlers.onDispute : undefined}
        topInset={insets.top}
        bottomInset={insets.bottom}
      />
      {sheets}
    </View>
  )
}
