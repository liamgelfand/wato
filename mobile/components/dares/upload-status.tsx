import { StyleSheet, View } from 'react-native'
import Animated, { FadeIn, FadeOut, LinearTransition, useAnimatedStyle, useReducedMotion, withSpring, withTiming } from 'react-native-reanimated'
import { useUploadJobs } from '../../hooks/use-upload-jobs'
import { uploadQueue } from '../../lib/dares/upload-platform'
import type { UploadJob } from '../../lib/dares/upload-queue'
import { radii, spacing } from '../../theme/layout'
import { springs } from '../../theme/motion'
import { useTheme } from '../../theme/use-theme'
import { Button } from '../ui/button'
import { Text } from '../ui/text'

export function uploadLabel(j: UploadJob) {
  switch (j.phase) {
    case 'queued':
    case 'starting':
      return 'Getting ready…'
    case 'uploading':
      return j.retries > 0 ? `Retrying… ${Math.round(j.progress * 100)}%` : `Uploading ${Math.round(j.progress * 100)}%`
    case 'finalizing':
      return 'Finishing up…'
    case 'processing':
      return 'Processing your clip…'
    case 'done':
      return 'Posted'
    case 'failed':
      return j.fatal ? j.error ?? 'Upload failed' : "Couldn't upload. Your clip is saved."
  }
}

function Bar({ value }: { value: number }) {
  const { colors } = useTheme()
  const reduced = useReducedMotion()
  const style = useAnimatedStyle(() => ({
    transform: [{ scaleX: reduced ? value : withSpring(value, springs.snappy) }],
  }))
  return (
    <View style={[styles.track, { backgroundColor: colors.borderControl }]}>
      <Animated.View style={[styles.fill, { backgroundColor: colors.accent }, style]} />
    </View>
  )
}

/** Non-blocking upload progress; shows only while something is uploading or has failed. */
export function UploadStatus() {
  const { colors } = useTheme()
  const jobs = useUploadJobs().filter((j) => j.phase !== 'done')
  if (!jobs.length) return null
  return (
    <Animated.View
      entering={FadeIn.duration(160)}
      exiting={FadeOut.duration(120)}
      layout={LinearTransition.springify().damping(22).stiffness(300)}
      style={styles.wrap}
      accessibilityLiveRegion="polite"
    >
      {jobs.map((j) => (
        <View key={j.id} style={[styles.card, { backgroundColor: colors.surfaceRaised, borderColor: colors.borderCard }]}>
          <Text variant="label" numberOfLines={1}>
            {uploadLabel(j)}
          </Text>
          {j.phase === 'failed' ? (
            <View style={styles.actions}>
              {!j.fatal ? <Button label="Retry" size="md" onPress={() => uploadQueue.retry(j.id)} /> : null}
              <Button label={j.fatal ? 'Dismiss' : 'Discard'} variant="ghost" onPress={() => uploadQueue.dismiss(j.id)} />
            </View>
          ) : (
            <Bar value={j.phase === 'uploading' ? j.progress : j.phase === 'processing' ? 1 : 0.02} />
          )}
        </View>
      ))}
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  card: { borderWidth: 1, borderRadius: radii.md, padding: spacing.md, gap: spacing.sm },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { height: 4, width: '100%', borderRadius: 2, transformOrigin: 'left' },
  actions: { flexDirection: 'row', gap: spacing.sm },
})
