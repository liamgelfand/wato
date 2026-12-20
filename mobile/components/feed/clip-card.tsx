import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { Image, StyleSheet, View, useWindowDimensions } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { LinearGradient } from 'expo-linear-gradient'
import { VideoView, useVideoPlayer } from 'expo-video'
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import type { Attempt } from '../../lib/api-v2/endpoints'
import { Avatar } from '../ui/avatar'
import { Button } from '../ui/button'
import { Icon, type IconName } from '../ui/icon'
import { IconButton } from '../ui/icon-button'
import { Pressable } from '../ui/pressable'
import { ReactionBurst } from '../ui/reaction-burst'
import { Text } from '../ui/text'
import { AnimatedCount } from '../ui/animated-count'
import { formatCount } from '../ui/reaction-bar'
import { useCommentCount, useLikeClip } from '../social/clip-social'
import {
  holdEnd,
  holdStart,
  initialGestureState,
  isPlaying,
  progressFraction,
  setPaused,
  tap,
  type ClipGestureState,
  type GestureResult,
} from '../../lib/dares/clip-gestures'
import { useTheme } from '../../theme/use-theme'
import { MIN_TOUCH, radii, spacing } from '../../theme/layout'
import { haptic } from '../../theme/haptics'

const GLYPH_MS = 600
const MUTE_VISIBLE_MS = 2000
const HOLD_MS = 250
/** Right-edge strip (fraction of width) where a tap also reveals the mute button. */
const RAIL_ZONE = 0.8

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

function ClipVideo({
  uri,
  play,
  active,
  muted,
  progress,
  onReady,
}: {
  uri: string
  play: boolean
  active: boolean
  muted: boolean
  progress: SharedValue<number>
  onReady: () => void
}) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true
    p.muted = muted
    p.timeUpdateEventInterval = 0.1
  })

  useEffect(() => {
    player.muted = muted
  }, [player, muted])

  useEffect(() => {
    if (play) player.play()
    else player.pause()
  }, [player, play])

  // Leaving the page resets the clip so it starts from the top next time.
  useEffect(() => {
    if (active) return
    player.currentTime = 0
    progress.value = 0
  }, [player, active, progress])

  useEffect(() => {
    const sub = player.addListener('timeUpdate', ({ currentTime }) => {
      progress.value = withTiming(progressFraction(currentTime, player.duration), { duration: 120, easing: Easing.linear })
    })
    return () => sub.remove()
  }, [player, progress])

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

type Heart = { id: number; x: number; y: number }

function HeartPop({ x, y, color }: { x: number; y: number; color: string }) {
  const t = useSharedValue(0)
  useEffect(() => {
    t.value = withTiming(1, { duration: 800, easing: Easing.out(Easing.cubic) })
  }, [t])
  const style = useAnimatedStyle(() => ({
    opacity: t.value < 0.6 ? 1 : 1 - (t.value - 0.6) / 0.4,
    transform: [{ scale: interpolate(t.value, [0, 0.2, 1], [0.4, 1.15, 1]) }],
  }))
  return (
    <View pointerEvents="none" style={[styles.heartAnchor, { left: x, top: y }]}>
      <Animated.View style={[styles.heart, style]}>
        <Icon name="heart" size={84} color={color} />
      </Animated.View>
      <ReactionBurst icon="heart" color={color} trigger={1} count={6} size={22} />
    </View>
  )
}

function CommentButton({ attempt, onPress, color }: { attempt: Attempt; onPress: () => void; color: string }) {
  const count = useCommentCount(attempt.id)
  return (
    <Pressable accessibilityLabel={`Comments, ${count}`} accessibilityHint="Opens comments" style={styles.railButton} onPress={onPress}>
      <Icon name="chatbubble-outline" size={26} color={color} />
      <AnimatedCount value={count} format={formatCount} variant="caption" tone="onVideo" style={styles.shadow} accessibilityElementsHidden />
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
  const { width } = useWindowDimensions()
  const [ready, setReady] = useState(false)
  const [g, setG] = useState<ClipGestureState>(initialGestureState)
  const gRef = useRef(g)
  const [glyph, setGlyph] = useState<IconName>('pause')
  const [hearts, setHearts] = useState<Heart[]>([])
  const [revealed, setRevealed] = useState(false)
  const revealTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const heartId = useRef(0)
  const flash = useSharedValue(0)
  const muteOpacity = useSharedValue(0)
  const progress = useSharedValue(0)
  const like = useLikeClip(attempt.id)
  const playback = attempt.clip.playback
  const name = attempt.user.displayName || attempt.user.username
  const giverName = attempt.dare.giver.displayName || attempt.dare.giver.username
  const poster = playback?.posterUrl ?? playback?.thumbnailUrl ?? null
  const muteVisible = g.paused || revealed

  const flashGlyph = useCallback(
    (icon: IconName) => {
      setGlyph(icon)
      flash.value = 0
      flash.value = withSequence(withTiming(1, { duration: 90 }), withTiming(0, { duration: GLYPH_MS - 90 }))
    },
    [flash],
  )

  const reveal = useCallback(() => {
    setRevealed(true)
    if (revealTimer.current) clearTimeout(revealTimer.current)
    revealTimer.current = setTimeout(() => setRevealed(false), MUTE_VISIBLE_MS)
  }, [])

  const apply = useCallback(
    (r: GestureResult) => {
      gRef.current = r.state
      setG(r.state)
      if (r.effects.flash) {
        haptic.press()
        flashGlyph(r.effects.flash === 'pause' ? 'pause' : 'play')
      }
      if (r.effects.like) {
        const { x, y } = r.effects.like
        haptic.react()
        const id = ++heartId.current
        setHearts((h) => [...h, { id, x, y }])
        setTimeout(() => setHearts((h) => h.filter((i) => i.id !== id)), 900)
        void like()
      }
    },
    [flashGlyph, like],
  )

  const onTap = useCallback(
    (x: number, y: number) => {
      if (x > width * RAIL_ZONE) reveal()
      apply(tap(gRef.current, Date.now(), x, y))
    },
    [apply, reveal, width],
  )
  const onHoldStart = useCallback(() => apply(holdStart(gRef.current)), [apply])
  const onHoldEnd = useCallback(() => {
    if (gRef.current.holding) apply(holdEnd(gRef.current))
  }, [apply])

  // Swiping away resets the clip: it starts unpaused next time.
  useEffect(() => {
    if (active) return
    gRef.current = initialGestureState
    setG(initialGestureState)
    setRevealed(false)
  }, [active])

  useEffect(() => {
    muteOpacity.value = withTiming(muteVisible ? 1 : 0, { duration: 180 })
  }, [muteVisible, muteOpacity])

  useEffect(
    () => () => {
      if (revealTimer.current) clearTimeout(revealTimer.current)
    },
    [],
  )

  const toggleMute = () => {
    haptic.press()
    reveal()
    flashGlyph(muted ? 'volume-high' : 'volume-mute')
    onToggleMute()
  }

  const tapGesture = Gesture.Tap()
    .maxDuration(HOLD_MS)
    .onEnd((e, ok) => {
      if (ok) scheduleOnRN(onTap, e.x, e.y)
    })
  const holdGesture = Gesture.LongPress()
    .minDuration(HOLD_MS)
    .maxDistance(24)
    .onStart(() => {
      scheduleOnRN(onHoldStart)
    })
    .onFinalize(() => {
      scheduleOnRN(onHoldEnd)
    })
  const gesture = Gesture.Race(holdGesture, tapGesture)

  const flashStyle = useAnimatedStyle(() => ({
    opacity: flash.value,
    transform: [{ scale: 0.8 + 0.2 * flash.value }],
  }))
  const muteStyle = useAnimatedStyle(() => ({ opacity: muteOpacity.value }))
  const progressStyle = useAnimatedStyle(() => ({ width: `${progress.value * 100}%` }))

  return (
    <View style={{ height, backgroundColor: colors.surfaceSunken }}>
      {/* Blurred poster holds the frame until the first video frame renders. */}
      {poster && !ready ? <Image source={{ uri: poster }} blurRadius={24} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
      {near && playback ? (
        <ClipVideo
          uri={playback.hlsUrl}
          play={active && isPlaying(g)}
          active={active}
          muted={muted}
          progress={progress}
          onReady={() => setReady(true)}
        />
      ) : null}

      <GestureDetector gesture={gesture}>
        <View
          accessible
          accessibilityRole="button"
          accessibilityLabel={`${name}: ${attempt.dare.title}`}
          accessibilityHint={g.paused ? 'Paused. Activate to play' : 'Activate to pause'}
          accessibilityActions={[
            { name: 'activate', label: g.paused ? 'Play' : 'Pause' },
            { name: 'like', label: 'Like' },
            { name: 'mute', label: muted ? 'Unmute' : 'Mute' },
          ]}
          onAccessibilityAction={(e) => {
            const action = e.nativeEvent.actionName
            if (action === 'activate') apply(setPaused(gRef.current, !gRef.current.paused))
            else if (action === 'like') apply({ state: gRef.current, effects: { like: { x: width / 2, y: height / 2 } } })
            else if (action === 'mute') toggleMute()
          }}
          style={StyleSheet.absoluteFill}
        />
      </GestureDetector>

      <View pointerEvents="none" style={styles.center}>
        <Animated.View style={flashStyle}>
          <View style={styles.disc}>
            <Icon name={glyph} size={34} color={colors.onVideo} />
          </View>
        </Animated.View>
      </View>

      {hearts.map((h) => (
        <HeartPop key={h.id} x={h.x} y={h.y} color={colors.onVideo} />
      ))}

      <LinearGradient pointerEvents="none" colors={['rgba(0,0,0,0.55)', 'rgba(0,0,0,0)']} style={[styles.topScrim, { height: topInset + 96 }]} />
      <LinearGradient pointerEvents="none" colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.78)']} style={[styles.bottomScrim, { height: bottomInset + 300 }]} />

      <View style={[styles.top, { paddingTop: topInset + spacing.sm }]} pointerEvents="box-none">
        {onClose ? <IconButton variant="video" icon="close" label="Close" onPress={onClose} /> : null}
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
          <Animated.View
            style={muteStyle}
            pointerEvents={muteVisible ? 'auto' : 'none'}
            accessibilityElementsHidden={!muteVisible}
            importantForAccessibility={muteVisible ? 'auto' : 'no-hide-descendants'}
          >
            <IconButton variant="video" icon={muted ? 'volume-mute' : 'volume-high'} label={muted ? 'Unmute' : 'Mute'} onPress={toggleMute} />
          </Animated.View>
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

      <View pointerEvents="none" style={[styles.progressTrack, { bottom: bottomInset }]}>
        <Animated.View style={[styles.progressFill, { backgroundColor: colors.onVideo }, progressStyle]} />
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
  progressTrack: { position: 'absolute', left: 0, right: 0, height: 2, backgroundColor: 'rgba(255,255,255,0.25)' },
  progressFill: { height: 2 },
  heartAnchor: { position: 'absolute', width: 0, height: 0, alignItems: 'center', justifyContent: 'center' },
  heart: { position: 'absolute', width: 96, height: 96, alignItems: 'center', justifyContent: 'center' },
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
