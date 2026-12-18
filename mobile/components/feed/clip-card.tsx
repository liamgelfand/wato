import { memo, useEffect, useState } from 'react'
import { Image, StyleSheet, View } from 'react-native'
import { LinearGradient } from 'expo-linear-gradient'
import { VideoView, useVideoPlayer } from 'expo-video'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'
import type { Attempt } from '../../lib/api-v2/endpoints'
import { Avatar } from '../ui/avatar'
import { Button } from '../ui/button'
import { Icon } from '../ui/icon'
import { IconButton } from '../ui/icon-button'
import { Pressable } from '../ui/pressable'
import { Text } from '../ui/text'
import { formatCount } from '../ui/reaction-bar'
import { useCommentCount } from '../social/clip-social'
import { useTheme } from '../../theme/use-theme'
import { MIN_TOUCH, radii, spacing } from '../../theme/layout'
import { duration, springs } from '../../theme/motion'
import { haptic } from '../../theme/haptics'

export type ClipCardProps = {
  attempt: Attempt
  height: number
  /** This card is the visible page and the screen is focused. */
  active: boolean
  /** Within one page of the visible card: mount the player so the clip is ready to start. */
  near: boolean
  muted: boolean
  onToggleMute: () => void
  onOpenDetail?: (a: Attempt) => void
  /** Opens the comments sheet; shows the comment button in the action rail when set. */
  onComments?: (a: Attempt) => void
  onShare?: (a: Attempt) => void
  onMore?: (a: Attempt) => void
  /** Group-dare clips awaiting the dare-giver's call; only passed when the viewer is the giver. */
  onConfirm?: (a: Attempt) => void
  onDispute?: (a: Attempt) => void
  /** Shows a close button (detail view). */
  onClose?: () => void
  bottomInset?: number
  topInset?: number
}

function ClipVideo({ uri, play, muted, onReady }: { uri: string; play: boolean; muted: boolean; onReady: () => void }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true
    p.muted = muted
  })

  useEffect(() => {
    player.muted = muted
  }, [player, muted])

  useEffect(() => {
    if (play) player.play()
    else player.pause()
  }, [player, play])

  return (
    <VideoView
      player={player}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      nativeControls={false}
      allowsPictureInPicture={false}
      onFirstFrameRender={onReady}
    />
  )
}

function CommentButton({ attempt, onPress, color }: { attempt: Attempt; onPress: () => void; color: string }) {
  const count = useCommentCount(attempt.id)
  return (
    <Pressable accessibilityLabel={`Comments, ${count}`} accessibilityHint="Opens comments" style={styles.railButton} onPress={onPress}>
      <Icon name="chatbubble-outline" size={26} color={color} />
      <Text variant="caption" tone="onVideo" style={styles.shadow} accessibilityElementsHidden>
        {formatCount(count)}
      </Text>
    </Pressable>
  )
}

function ClipCardBase({
  attempt,
  height,
  active,
  near,
  muted,
  onToggleMute,
  onOpenDetail,
  onComments,
  onShare,
  onMore,
  onConfirm,
  onDispute,
  onClose,
  bottomInset = 0,
  topInset = 0,
}: ClipCardProps) {
  const { colors } = useTheme()
  const reduced = useReducedMotion()
  const [ready, setReady] = useState(false)
  const flash = useSharedValue(0)
  const playback = attempt.clip.playback
  const name = attempt.user.displayName || attempt.user.username
  const giverName = attempt.dare.giver.displayName || attempt.dare.giver.username
  const poster = playback?.posterUrl ?? playback?.thumbnailUrl ?? null

  const toggle = () => {
    haptic.press()
    flash.value = reduced
      ? withTiming(1, { duration: 0 }, () => {
          flash.value = withTiming(0, { duration: 600 })
        })
      : withSpring(1, springs.bouncy, () => {
          flash.value = withTiming(0, { duration: duration.slow })
        })
    onToggleMute()
  }

  const flashStyle = useAnimatedStyle(() => ({
    opacity: flash.value,
    transform: [{ scale: 0.8 + 0.2 * flash.value }],
  }))

  return (
    <View style={{ height, backgroundColor: colors.surfaceSunken }}>
      {/* Blurred poster holds the frame until the first video frame renders. */}
      {poster && !ready ? <Image source={{ uri: poster }} blurRadius={24} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
      {near && playback ? <ClipVideo uri={playback.hlsUrl} play={active} muted={muted} onReady={() => setReady(true)} /> : null}

      <Pressable
        accessibilityLabel={`${name}: ${attempt.dare.title}`}
        accessibilityHint={muted ? 'Tap to unmute' : 'Tap to mute'}
        hapticOnPress={false}
        scaleTo={1}
        onPress={toggle}
        style={StyleSheet.absoluteFill}
      />

      <View pointerEvents="none" style={styles.center}>
        <Animated.View style={flashStyle}>
          <View style={styles.disc}>
            <Icon name={muted ? 'volume-mute' : 'volume-high'} size={34} color={colors.onVideo} />
          </View>
        </Animated.View>
      </View>

      <LinearGradient pointerEvents="none" colors={['rgba(0,0,0,0.55)', 'rgba(0,0,0,0)']} style={[styles.topScrim, { height: topInset + 96 }]} />
      <LinearGradient pointerEvents="none" colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.78)']} style={[styles.bottomScrim, { height: bottomInset + 300 }]} />

      <View style={[styles.top, { paddingTop: topInset + spacing.sm }]} pointerEvents="box-none">
        {onClose ? <IconButton variant="video" icon="close" label="Close" onPress={onClose} /> : null}
        <View style={styles.spacer} />
        <IconButton variant="video" icon={muted ? 'volume-mute' : 'volume-high'} label={muted ? 'Unmute' : 'Mute'} onPress={onToggleMute} />
      </View>

      <View style={[styles.bottom, { paddingBottom: bottomInset + spacing.md }]} pointerEvents="box-none">
        <View style={styles.meta} pointerEvents="box-none">
          {attempt.status === 'PENDING_CONFIRMATION' ? (
            <View style={styles.pending} accessible accessibilityLabel={`Not confirmed yet. Dare from ${giverName}`}>
              <Text variant="caption" tone="onVideo">
                Not confirmed yet
              </Text>
              <Text variant="caption" tone="onVideo" style={styles.pendingGiver} numberOfLines={1}>
                Dare from {giverName}
              </Text>
            </View>
          ) : null}
          <Pressable accessibilityLabel={`Open clip: ${attempt.dare.title}`} scaleTo={0.99} onPress={() => onOpenDetail?.(attempt)} style={styles.metaTap}>
            <Text variant="title" tone="onVideo" style={styles.dare} numberOfLines={3}>
              {attempt.dare.title}
            </Text>
            <View style={styles.author}>
              <Avatar name={name} uri={attempt.user.avatarUrl} size={28} />
              <Text variant="label" tone="onVideo" numberOfLines={1} style={styles.authorName}>
                @{attempt.user.username}
              </Text>
            </View>
          </Pressable>
          {onConfirm && onDispute && attempt.status === 'PENDING_CONFIRMATION' ? (
            <View style={styles.giverActions}>
              <Button label="Confirm" icon="checkmark" onPress={() => onConfirm(attempt)} />
              <Button label="Dispute" variant="secondary" onPress={() => onDispute(attempt)} />
            </View>
          ) : null}
        </View>

        <View style={styles.rail}>
          {onComments ? <CommentButton attempt={attempt} onPress={() => onComments(attempt)} color={colors.onVideo} /> : null}
          <Pressable accessibilityLabel="Share clip" style={styles.railButton} onPress={() => onShare?.(attempt)}>
            <Icon name="arrow-redo-outline" size={26} color={colors.onVideo} />
            <Text variant="caption" tone="onVideo" style={styles.shadow} accessibilityElementsHidden>
              Share
            </Text>
          </Pressable>
          <Pressable accessibilityLabel="More options" style={styles.railButton} onPress={() => onMore?.(attempt)}>
            <Icon name="ellipsis-horizontal" size={26} color={colors.onVideo} />
          </Pressable>
        </View>
      </View>
    </View>
  )
}

export const ClipCard = memo(ClipCardBase)

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', ...StyleSheet.absoluteFill },
  disc: { width: 72, height: 72, borderRadius: radii.full, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  topScrim: { position: 'absolute', top: 0, left: 0, right: 0 },
  bottomScrim: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  top: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  spacer: { flex: 1 },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingLeft: spacing.md, paddingRight: spacing.sm, flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  meta: { flex: 1, gap: spacing.sm },
  pending: { alignSelf: 'flex-start', paddingHorizontal: spacing.sm + 2, minHeight: 28, paddingVertical: spacing.xs, justifyContent: 'center', borderRadius: radii.md, backgroundColor: 'rgba(0,0,0,0.45)' },
  pendingGiver: { fontSize: 11, opacity: 0.8 },
  metaTap: { gap: spacing.sm + 2, paddingBottom: spacing.xs },
  dare: { textShadowColor: 'rgba(0,0,0,0.5)', textShadowRadius: 8, textShadowOffset: { width: 0, height: 1 } },
  author: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  authorName: { flexShrink: 1 },
  giverActions: { flexDirection: 'row', gap: spacing.sm },
  rail: { alignItems: 'center', gap: spacing.xs },
  railButton: { minWidth: MIN_TOUCH + 4, minHeight: MIN_TOUCH + 12, alignItems: 'center', justifyContent: 'center', gap: 2 },
  shadow: { textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4, textShadowOffset: { width: 0, height: 1 } },
})
