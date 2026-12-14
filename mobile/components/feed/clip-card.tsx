import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { LinearGradient } from 'expo-linear-gradient'
import { VideoView, useVideoPlayer } from 'expo-video'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Avatar } from '../ui/avatar'
import { Icon } from '../ui/icon'
import { IconButton } from '../ui/icon-button'
import { Pressable } from '../ui/pressable'
import { PointsPill } from '../ui/points-pill'
import { applyReaction, formatCount, ReactionBar, type ReactionKind, type ReactionState } from '../ui/reaction-bar'
import { ReactionBurst } from '../ui/reaction-burst'
import { useToast } from '../ui/toast'
import { Text } from '../ui/text'
import { useTheme } from '../../theme/use-theme'
import { MIN_TOUCH, radii, spacing } from '../../theme/layout'
import { duration, springs } from '../../theme/motion'
import { haptic } from '../../theme/haptics'
import { syncReaction } from '../../mock/api'
import type { MockClip } from '../../mock/clips'

type ClipCardProps = {
  clip: MockClip
  height: number
  /** This card is the visible page and the screen is focused. */
  active: boolean
  /** Within one page of the visible card: mount the video so it is ready to play. */
  near: boolean
  muted: boolean
  onToggleMute: () => void
  onOpenDetail?: (clip: MockClip) => void
  onShare?: (clip: MockClip) => void
  onComments?: (clip: MockClip) => void
  /** Shows a close button (detail view). */
  onClose?: () => void
  /** Space to keep clear at the bottom (tab bar, safe area). */
  bottomInset?: number
  topInset?: number
}

function ClipVideo({
  uri,
  play,
  muted,
  onReady,
}: {
  uri: string
  play: boolean
  muted: boolean
  onReady: () => void
}) {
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

function ClipCardBase({
  clip,
  height,
  active,
  near,
  muted,
  onToggleMute,
  onOpenDetail,
  onShare,
  onComments,
  onClose,
  bottomInset = 0,
  topInset = 0,
}: ClipCardProps) {
  const { colors } = useTheme()
  const toast = useToast()
  const reduced = useReducedMotion()
  const [paused, setPaused] = useState(false)
  const [ready, setReady] = useState(false)
  const [reactions, setReactions] = useState<ReactionState>({ counts: clip.reactions, mine: null })
  const reactionsRef = useRef(reactions)
  reactionsRef.current = reactions
  const [burst, setBurst] = useState(0)
  const pausedFlash = useSharedValue(0)
  const doubleTapPop = useSharedValue(0)

  // New page: always start un-paused.
  useEffect(() => {
    if (!active) setPaused(false)
  }, [active])

  const react = useCallback(
    (kind: ReactionKind) => {
      const before = reactionsRef.current
      const next = applyReaction(before, kind)
      reactionsRef.current = next
      setReactions(next) // optimistic
      syncReaction(clip.id, next.mine).catch(() => {
        // Roll back only if nothing newer happened since.
        if (reactionsRef.current === next) setReactions(before)
        toast.show({ message: "Couldn't send that reaction", tone: 'error' })
      })
    },
    [clip.id, toast]
  )

  const togglePause = useCallback(() => {
    haptic.press()
    setPaused((p) => !p)
  }, [])

  const doubleTapReact = useCallback(() => {
    if (reactionsRef.current.mine !== 'fire') {
      haptic.react()
      react('fire')
    } else {
      haptic.react()
    }
    setBurst((n) => n + 1)
  }, [react])

  useEffect(() => {
    pausedFlash.value = withTiming(paused ? 1 : 0, { duration: duration.fast })
  }, [paused, pausedFlash])

  const gesture = Gesture.Exclusive(
    Gesture.Tap()
      .numberOfTaps(2)
      .maxDuration(250)
      .onEnd((_e, ok) => {
        if (!ok) return
        doubleTapPop.value = reduced
          ? withSequence(withTiming(1, { duration: 60 }), withTiming(0, { duration: 400 }))
          : withSequence(withSpring(1, springs.bouncy), withTiming(0, { duration: 420 }))
        scheduleOnRN(doubleTapReact)
      }),
    Gesture.Tap()
      .numberOfTaps(1)
      .onEnd((_e, ok) => {
        if (ok) scheduleOnRN(togglePause)
      })
  )

  const pausedStyle = useAnimatedStyle(() => ({
    opacity: pausedFlash.value,
    transform: [{ scale: 0.8 + 0.2 * pausedFlash.value }],
  }))
  const popStyle = useAnimatedStyle(() => ({
    opacity: doubleTapPop.value,
    transform: [{ scale: 0.6 + 0.6 * doubleTapPop.value }],
  }))

  return (
    <View style={{ height, backgroundColor: clip.tint }}>
      {near ? (
        <ClipVideo uri={clip.videoUrl} play={active && !paused} muted={muted} onReady={() => setReady(true)} />
      ) : null}
      {!ready ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: clip.tint }]} /> : null}

      <GestureDetector gesture={gesture}>
        <View
          style={StyleSheet.absoluteFill}
          accessible
          accessibilityRole="button"
          accessibilityLabel={`${clip.author.name}: ${clip.dare}`}
          accessibilityHint="Double tap to pause or play"
          accessibilityActions={[{ name: 'activate', label: paused ? 'Play' : 'Pause' }]}
          onAccessibilityAction={togglePause}
        />
      </GestureDetector>

      <View pointerEvents="none" style={styles.center}>
        <Animated.View style={pausedStyle}>
          <View style={styles.pausedDisc}>
            <Icon name="play" size={34} color={colors.onVideo} />
          </View>
        </Animated.View>
        <Animated.View style={[styles.center, StyleSheet.absoluteFill, popStyle]}>
          <Icon name="flame" size={96} color={colors.accent} />
        </Animated.View>
        <ReactionBurst icon="flame" color={colors.accent} trigger={burst} size={26} />
      </View>

      <LinearGradient
        pointerEvents="none"
        colors={['rgba(0,0,0,0.55)', 'rgba(0,0,0,0)']}
        style={[styles.topScrim, { height: topInset + 96 }]}
      />
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.78)']}
        style={[styles.bottomScrim, { height: bottomInset + 300 }]}
      />

      <View style={[styles.top, { paddingTop: topInset + spacing.sm }]} pointerEvents="box-none">
        {onClose ? <IconButton variant="video" icon="close" label="Close" onPress={onClose} /> : null}
        <View style={styles.groupTag} accessible accessibilityLabel={`Group ${clip.group}`}>
          <Icon name="people" size={14} color={colors.onVideo} />
          <Text variant="label" tone="onVideo" numberOfLines={1}>
            {clip.group}
          </Text>
        </View>
        <View style={styles.topSpacer} />
        <IconButton
          variant="video"
          icon={muted ? 'volume-mute' : 'volume-high'}
          label={muted ? 'Unmute' : 'Mute'}
          onPress={onToggleMute}
        />
      </View>

      <View style={[styles.bottom, { paddingBottom: bottomInset + spacing.md }]} pointerEvents="box-none">
        <View style={styles.meta} pointerEvents="box-none">
          <Pressable
            accessibilityLabel={`Open clip: ${clip.dare}`}
            scaleTo={0.99}
            onPress={() => onOpenDetail?.(clip)}
            style={styles.metaTap}
          >
            <PointsPill points={clip.points} variant="dark" />
            <Text variant="title" tone="onVideo" style={styles.dare} numberOfLines={3}>
              {clip.dare}
            </Text>
            <View style={styles.author}>
              <Avatar name={clip.author.name} size={28} />
              <Text variant="label" tone="onVideo" numberOfLines={1} style={styles.authorName}>
                {clip.author.handle}
              </Text>
            </View>
          </Pressable>
        </View>

        <View style={styles.rail}>
          <ReactionBar state={reactions} onReact={react} tone="video" />
          <Pressable
            accessibilityLabel={`${clip.comments} comments`}
            style={styles.railButton}
            onPress={() => onComments?.(clip)}
          >
            <Icon name="chatbubble-outline" size={26} color={colors.onVideo} />
            <Text variant="stat" tone="onVideo" style={styles.shadow} accessibilityElementsHidden>
              {formatCount(clip.comments)}
            </Text>
          </Pressable>
          <Pressable accessibilityLabel="Share clip" style={styles.railButton} onPress={() => onShare?.(clip)}>
            <Icon name="arrow-redo-outline" size={26} color={colors.onVideo} />
            <Text variant="caption" tone="onVideo" style={styles.shadow} accessibilityElementsHidden>
              Share
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  )
}

export const ClipCard = memo(ClipCardBase)

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', ...StyleSheet.absoluteFillObject },
  pausedDisc: {
    width: 72,
    height: 72,
    borderRadius: radii.full,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topScrim: { position: 'absolute', top: 0, left: 0, right: 0 },
  bottomScrim: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  top: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  groupTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    minHeight: MIN_TOUCH - 12,
    paddingHorizontal: spacing.sm + 4,
    borderRadius: radii.full,
    backgroundColor: 'rgba(0,0,0,0.38)',
    flexShrink: 1,
  },
  topSpacer: { flex: 1 },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
  },
  meta: { flex: 1 },
  metaTap: { gap: spacing.sm + 2, paddingBottom: spacing.xs },
  dare: { textShadowColor: 'rgba(0,0,0,0.5)', textShadowRadius: 8, textShadowOffset: { width: 0, height: 1 } },
  author: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  authorName: { flexShrink: 1 },
  rail: { alignItems: 'center', gap: spacing.xs },
  railButton: {
    minWidth: MIN_TOUCH + 4,
    minHeight: MIN_TOUCH + 12,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  shadow: { textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4, textShadowOffset: { width: 0, height: 1 } },
})
