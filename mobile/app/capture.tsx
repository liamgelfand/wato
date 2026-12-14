import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Linking, StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { CameraView, useCameraPermissions, useMicrophonePermissions, type CameraType } from 'expo-camera'
import { VideoView, useVideoPlayer } from 'expo-video'
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RecordButton } from '../components/capture/record-button'
import { Button } from '../components/ui/button'
import { Chip } from '../components/ui/chip'
import { EmptyState } from '../components/ui/empty-state'
import { IconButton } from '../components/ui/icon-button'
import { Text } from '../components/ui/text'
import { useToast } from '../components/ui/toast'
import { useTheme } from '../theme/use-theme'
import { spacing } from '../theme/layout'
import { haptic } from '../theme/haptics'

const MAX_SECONDS = 30
const MIN_SECONDS = 1
const COUNTDOWN_FROM = 3

type Phase = 'ready' | 'countdown' | 'recording' | 'review'

function formatClock(seconds: number) {
  const s = Math.min(MAX_SECONDS, Math.floor(seconds))
  return `0:${String(s).padStart(2, '0')}`
}

function Review({ uri, onRetake, onPost, posting }: { uri: string; onRetake: () => void; onPost: () => void; posting: boolean }) {
  const insets = useSafeAreaInsets()
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true
    p.play()
  })

  return (
    <View style={styles.fill}>
      <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />
      <View style={[styles.reviewBar, { paddingBottom: insets.bottom + spacing.md }]}>
        <Button label="Retake" variant="secondary" icon="refresh" onPress={onRetake} disabled={posting} style={styles.reviewButton} />
        <Button label="Post" icon="paper-plane" loading={posting} onPress={onPost} style={styles.reviewButton} />
      </View>
    </View>
  )
}

export default function CaptureScreen() {
  const { colors, isDark } = useTheme()
  const insets = useSafeAreaInsets()
  const toast = useToast()
  const [camera, requestCamera] = useCameraPermissions()
  const [mic, requestMic] = useMicrophonePermissions()
  const cameraRef = useRef<CameraView>(null)
  const [facing, setFacing] = useState<CameraType>('back')
  const [torch, setTorch] = useState(false)
  const [timerOn, setTimerOn] = useState(true)
  const [cameraReady, setCameraReady] = useState(false)
  const [phase, setPhase] = useState<Phase>('ready')
  const [count, setCount] = useState(COUNTDOWN_FROM)
  const [elapsed, setElapsed] = useState(0)
  const [uri, setUri] = useState<string | null>(null)
  const [posting, setPosting] = useState(false)
  const startedAt = useRef(0)
  const cancelled = useRef(false)

  // Ask for the mic once the camera is allowed; recording still works muted without it.
  useEffect(() => {
    if (camera?.granted && mic && !mic.granted && mic.canAskAgain) requestMic()
  }, [camera?.granted, mic, requestMic])

  // Stop if the app goes to the background mid-recording.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active' && phase === 'recording') cameraRef.current?.stopRecording()
    })
    return () => sub.remove()
  }, [phase])

  useEffect(() => {
    cancelled.current = false
    return () => {
      cancelled.current = true
    }
  }, [])

  const startRecording = useCallback(async () => {
    if (!cameraRef.current) return
    haptic.record()
    startedAt.current = Date.now()
    setElapsed(0)
    setPhase('recording')
    try {
      const result = await cameraRef.current.recordAsync({ maxDuration: MAX_SECONDS })
      if (cancelled.current) return
      const seconds = (Date.now() - startedAt.current) / 1000
      if (!result?.uri || seconds < MIN_SECONDS) {
        toast.show({ message: 'Too short — hold it a little longer', tone: 'error' })
        setPhase('ready')
        return
      }
      haptic.record()
      setUri(result.uri)
      setPhase('review')
    } catch {
      if (cancelled.current) return
      toast.show({ message: "Couldn't record. Try again.", tone: 'error' })
      setPhase('ready')
    }
  }, [toast])

  // Countdown: one tick per second, haptic on each, then record.
  useEffect(() => {
    if (phase !== 'countdown') return
    if (count <= 0) {
      startRecording()
      return
    }
    haptic.tick()
    const id = setTimeout(() => setCount((c) => c - 1), 1000)
    return () => clearTimeout(id)
  }, [phase, count, startRecording])

  useEffect(() => {
    if (phase !== 'recording') return
    const id = setInterval(() => setElapsed((Date.now() - startedAt.current) / 1000), 250)
    return () => clearInterval(id)
  }, [phase])

  const onRecordPress = () => {
    if (phase === 'recording') {
      cameraRef.current?.stopRecording()
    } else if (phase === 'countdown') {
      setPhase('ready')
    } else if (timerOn) {
      setCount(COUNTDOWN_FROM)
      setPhase('countdown')
    } else {
      startRecording()
    }
  }

  const onPost = async () => {
    setPosting(true)
    // Prototype: no upload yet. Simulate the round trip, then go back with a toast.
    await new Promise((r) => setTimeout(r, 600))
    haptic.post()
    router.back()
    toast.show({ message: 'Posted to your group', tone: 'success' })
  }

  const close = () => {
    if (phase === 'recording') cameraRef.current?.stopRecording()
    router.back()
  }

  if (!camera) {
    return <View style={[styles.fill, { backgroundColor: colors.surface }]} />
  }

  if (!camera.granted) {
    const canAsk = camera.canAskAgain
    return (
      <View style={[styles.fill, { backgroundColor: colors.surface, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <EmptyState
          icon="videocam-off-outline"
          title="Wato needs your camera"
          body={
            canAsk
              ? 'Dares are filmed in the app so your group sees them live. We only use the camera while you record.'
              : 'Camera access is turned off. Turn it on in Settings to film dares.'
          }
          actionLabel={canAsk ? 'Allow camera' : 'Open Settings'}
          onAction={() => (canAsk ? requestCamera() : Linking.openSettings())}
          secondaryLabel="Not now"
          onSecondary={() => router.back()}
        />
      </View>
    )
  }

  if (phase === 'review' && uri) {
    return (
      <View style={[styles.fill, { backgroundColor: '#000' }]}>
        <StatusBar style="light" />
        <Review
          uri={uri}
          posting={posting}
          onPost={onPost}
          onRetake={() => {
            haptic.select()
            setUri(null)
            setPhase('ready')
          }}
        />
        <View style={[styles.topBar, { top: insets.top + spacing.sm }]} pointerEvents="box-none">
          <IconButton variant="video" icon="close" label="Discard and close" onPress={close} />
        </View>
      </View>
    )
  }

  const recording = phase === 'recording'
  const busy = phase === 'countdown'

  return (
    <View style={[styles.fill, { backgroundColor: '#000' }]}>
      <StatusBar style="light" />
      <CameraView
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        facing={facing}
        mode="video"
        mute={!mic?.granted}
        enableTorch={torch && facing === 'back'}
        onCameraReady={() => setCameraReady(true)}
      />

      <View style={[styles.topBar, { top: insets.top + spacing.sm }]} pointerEvents="box-none">
        <IconButton variant="video" icon="close" label="Close camera" onPress={close} />
        {recording ? (
          <View style={styles.clock} accessible accessibilityLabel={`Recording, ${formatClock(elapsed)} of ${MAX_SECONDS} seconds`}>
            <View style={[styles.liveDot, { backgroundColor: colors.accent }]} />
            <Text variant="stat" tone="onVideo">
              {formatClock(elapsed)} / {formatClock(MAX_SECONDS)}
            </Text>
          </View>
        ) : null}
        <IconButton
          variant="video"
          icon={torch ? 'flash' : 'flash-off'}
          label={torch ? 'Turn torch off' : 'Turn torch on'}
          disabled={facing !== 'back' || recording}
          onPress={() => setTorch((t) => !t)}
        />
      </View>

      {busy ? (
        <Animated.View key={count} entering={FadeIn.duration(120)} exiting={FadeOut.duration(160)} style={styles.countdown} pointerEvents="none">
          <Text variant="hero" tone="onVideo" style={styles.countdownText} accessibilityLiveRegion="assertive">
            {Math.max(count, 1)}
          </Text>
        </Animated.View>
      ) : null}

      <View style={[styles.controls, { paddingBottom: insets.bottom + spacing.lg }]}>
        <View style={styles.side}>
          {!recording ? (
            <Chip label="3s timer" icon="timer-outline" selected={timerOn} onPress={() => setTimerOn((t) => !t)} />
          ) : null}
        </View>
        <RecordButton recording={recording} maxSeconds={MAX_SECONDS} disabled={!cameraReady} onPress={onRecordPress} />
        <View style={[styles.side, styles.sideEnd]}>
          <IconButton
            variant="video"
            icon="camera-reverse"
            label="Flip camera"
            disabled={recording}
            onPress={() => {
              haptic.select()
              setFacing((f) => (f === 'back' ? 'front' : 'back'))
            }}
          />
        </View>
      </View>

      {mic && !mic.granted && !recording ? (
        <View style={[styles.micNote, { bottom: insets.bottom + 140 }]}>
          <Text variant="caption" tone="onVideoMuted" style={{ textAlign: 'center' }}>
            Mic is off — clips will be silent.
          </Text>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  topBar: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  clock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm + 4,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  liveDot: { width: 8, height: 8, borderRadius: 4 },
  countdown: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  countdownText: { fontSize: 140, lineHeight: 150, letterSpacing: -4, textShadowColor: 'rgba(0,0,0,0.5)', textShadowRadius: 16 },
  controls: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  side: { flex: 1, alignItems: 'flex-start' },
  sideEnd: { alignItems: 'flex-end' },
  micNote: { position: 'absolute', left: 0, right: 0 },
  reviewBar: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    bottom: 0,
    flexDirection: 'row',
    gap: spacing.sm + 4,
  },
  reviewButton: { flex: 1 },
})
