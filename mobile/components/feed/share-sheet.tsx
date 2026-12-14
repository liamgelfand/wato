import { StyleSheet, View } from 'react-native'
import { Icon, type IconName } from '../ui/icon'
import { Pressable } from '../ui/pressable'
import { Sheet } from '../ui/sheet'
import { Text } from '../ui/text'
import { useToast } from '../ui/toast'
import { useTheme } from '../../theme/use-theme'
import { MIN_TOUCH, radii, spacing } from '../../theme/layout'
import type { MockClip } from '../../mock/clips'

const TARGETS: { key: string; label: string; icon: IconName }[] = [
  { key: 'messages', label: 'Messages', icon: 'chatbubble-ellipses' },
  { key: 'stories', label: 'Stories', icon: 'add-circle' },
  { key: 'tiktok', label: 'TikTok', icon: 'musical-notes' },
  { key: 'save', label: 'Save', icon: 'download' },
  { key: 'link', label: 'Copy link', icon: 'link' },
]

/** Prototype only: targets are placeholders until real share intents land. */
export function ShareSheet({ clip, onClose }: { clip: MockClip | null; onClose: () => void }) {
  const { colors } = useTheme()
  const toast = useToast()

  return (
    <Sheet visible={!!clip} onClose={onClose} title="Send it">
      {clip ? (
        <Text tone="textMuted" numberOfLines={2} style={styles.subtitle}>
          {clip.dare}
        </Text>
      ) : null}
      <View style={styles.grid}>
        {TARGETS.map((t) => (
          <Pressable
            key={t.key}
            accessibilityLabel={t.label}
            style={styles.target}
            onPress={() => {
              onClose()
              toast.show({ message: `${t.label} sharing coming soon` })
            }}
          >
            <View style={[styles.disc, { backgroundColor: colors.surfaceSunken, borderColor: colors.border }]}>
              <Icon name={t.icon} size={24} color={colors.text} />
            </View>
            <Text variant="caption" tone="textMuted" numberOfLines={1}>
              {t.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  subtitle: { marginTop: -spacing.sm, marginBottom: spacing.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, paddingBottom: spacing.sm },
  target: { width: 72, alignItems: 'center', gap: spacing.xs + 2 },
  disc: {
    width: MIN_TOUCH + 16,
    height: MIN_TOUCH + 16,
    borderRadius: radii.lg,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
