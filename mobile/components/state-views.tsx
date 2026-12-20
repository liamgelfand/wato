import { StyleSheet, View } from 'react-native'
import { describeError, isApiError } from '../lib/api-v2/errors'
import { radii, spacing } from '../theme/layout'
import { EmptyState } from './ui/empty-state'
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated'
import { Skeleton } from './ui/skeleton'

/** Skeleton rows shaped like a `UserRow` (avatar + two lines). */
export function RowSkeletons({ count = 5 }: { count?: number }) {
  return (
    <View style={styles.rows} accessibilityLabel="Loading" accessibilityRole="progressbar">
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={styles.row}>
          <Skeleton width={44} height={44} radius={radii.full} />
          <View style={styles.lines}>
            <Skeleton width="45%" height={14} />
            <Skeleton width="30%" height={12} />
          </View>
        </View>
      ))}
    </View>
  )
}

const DARE_SKELETON_ROW = 96
const DARE_SKELETON_GAP = 12

/** Fixed-height placeholders for dare rows; the block's height is constant so nothing shifts when data replaces it. */
export function DareSkeletons({ count = 4 }: { count?: number }) {
  return (
    <Animated.View
      entering={FadeIn.duration(160)}
      exiting={FadeOut.duration(120)}
      style={{ gap: DARE_SKELETON_GAP, minHeight: count * (DARE_SKELETON_ROW + DARE_SKELETON_GAP) }}
      accessibilityLabel="Loading"
      accessibilityRole="progressbar"
    >
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={[styles.row, { height: DARE_SKELETON_ROW }]}>
          <Skeleton width={44} height={44} radius={radii.full} />
          <View style={styles.lines}>
            <Skeleton width="60%" height={14} />
            <Skeleton width="85%" height={12} />
            <Skeleton width="35%" height={12} />
          </View>
        </View>
      ))}
    </Animated.View>
  )
}

/** Failed load: what went wrong, plus a retry. */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const offline = isApiError(error) && error.isNetwork
  return (
    <EmptyState
      icon={offline ? 'cloud-offline-outline' : 'alert-circle-outline'}
      title={offline ? "You're offline" : "Couldn't load this"}
      body={describeError(error)}
      actionLabel="Try again"
      onAction={onRetry}
    />
  )
}

const styles = StyleSheet.create({
  rows: { gap: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  lines: { flex: 1, gap: spacing.sm },
})
