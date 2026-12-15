import { StyleSheet, View } from 'react-native'
import { describeError, isApiError } from '../lib/api-v2/errors'
import { radii, spacing } from '../theme/layout'
import { EmptyState } from './ui/empty-state'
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
