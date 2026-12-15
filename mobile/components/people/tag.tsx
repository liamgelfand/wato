import { StyleSheet, View } from 'react-native'
import { useTheme } from '../../theme/use-theme'
import { radii, spacing } from '../../theme/layout'
import { Text } from '../ui/text'

/** Small outlined label (campus, privacy, role). */
export function Tag({ label, accent }: { label: string; accent?: boolean }) {
  const { colors } = useTheme()
  return (
    <View style={[styles.tag, { borderColor: accent ? colors.borderSelected : colors.borderControl }]}>
      <Text variant="caption" tone={accent ? 'accentText' : 'textMuted'}>
        {label}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  tag: { borderWidth: 1, borderRadius: radii.full, paddingHorizontal: spacing.sm + 2, paddingVertical: 2 },
})
