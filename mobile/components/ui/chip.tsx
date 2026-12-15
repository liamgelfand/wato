import { StyleSheet } from 'react-native'
import { useTheme } from '../../theme/use-theme'
import { MIN_TOUCH, hitSlop, radii, spacing } from '../../theme/layout'
import { Icon, type IconName } from './icon'
import { Pressable } from './pressable'
import { Text } from './text'

type ChipProps = {
  label: string
  selected?: boolean
  icon?: IconName
  onPress?: () => void
}

export function Chip({ label, selected = false, icon, onPress }: ChipProps) {
  const { colors } = useTheme()
  const fg = selected ? colors.accentText : colors.text

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      accessibilityRole="button"
      hapticOnPress="select"
      hitSlop={hitSlop}
      onPress={onPress}
      style={[
        styles.base,
        {
          backgroundColor: selected ? colors.accentSubtle : 'transparent',
          borderColor: selected ? colors.borderSelected : colors.borderControl,
          borderWidth: selected ? 1.5 : StyleSheet.hairlineWidth,
        },
      ]}
    >
      {selected ? <Icon name="checkmark" size={16} color={fg} /> : icon ? <Icon name={icon} size={16} color={fg} /> : null}
      <Text variant="label" style={{ color: fg, fontWeight: selected ? '700' : undefined }}>
        {label}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: {
    minHeight: MIN_TOUCH - 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    paddingHorizontal: spacing.md - 2,
    borderRadius: radii.full,
  },
})
