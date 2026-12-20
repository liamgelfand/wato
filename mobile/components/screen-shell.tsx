import type { ReactNode } from 'react'
import { KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../theme/use-theme'
import { spacing } from '../theme/layout'
import { RefreshBar } from './ui/refresh-bar'
import { IconButton } from './ui/icon-button'
import { Text } from './ui/text'

type Props = {
  title?: string
  subtitle?: string
  /** Show a back button (stack screens). */
  back?: boolean
  right?: ReactNode
  children: ReactNode
  /** Pinned under the scroll area, above the keyboard (primary action). */
  footer?: ReactNode
  refreshing?: boolean
  onRefresh?: () => void
  /** Background refresh: thin overlay bar at the top, no layout change. */
  busy?: boolean
  /** Plain View instead of ScrollView, for screens that own a FlatList. */
  fixed?: boolean
}

/** Safe-area, keyboard-aware screen with a left-aligned big title (no centered hero). */
export function ScreenShell({ title, subtitle, back, right, children, footer, refreshing, onRefresh, busy, fixed }: Props) {
  const { colors } = useTheme()
  const insets = useSafeAreaInsets()

  const header = (
    <View style={styles.header}>
      <View style={styles.topRow}>
        {back ? <IconButton icon="chevron-back" label="Back" onPress={() => router.back()} /> : <View />}
        {right}
      </View>
      {title ? <Text variant="title">{title}</Text> : null}
      {subtitle ? (
        <Text variant="body" tone="textMuted">
          {subtitle}
        </Text>
      ) : null}
    </View>
  )

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: colors.surface, paddingTop: insets.top }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {busy !== undefined ? (
        <View pointerEvents="none" style={[styles.busy, { top: insets.top }]}>
          <RefreshBar active={busy} />
        </View>
      ) : null}
      {fixed ? (
        <View style={styles.flex}>
          {header}
          {children}
        </View>
      ) : (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[styles.content, { paddingBottom: footer ? spacing.md : insets.bottom + spacing.xl }]}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.accent} /> : undefined
          }
        >
          {header}
          <View style={styles.body}>{children}</View>
        </ScrollView>
      )}
      {footer ? <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.md }]}>{footer}</View> : null}
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  busy: { position: 'absolute', left: 0, right: 0, height: 2, zIndex: 1 },
  content: { paddingHorizontal: spacing.lg },
  header: { gap: spacing.sm, paddingTop: spacing.sm, paddingHorizontal: 0 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 },
  body: { gap: spacing.md, marginTop: spacing.md },
  footer: { paddingHorizontal: spacing.lg, gap: spacing.sm },
})
