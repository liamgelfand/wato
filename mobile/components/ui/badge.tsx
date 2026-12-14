import { View } from 'react-native'
import { useTheme } from '../../theme/use-theme'
import { Text } from './text'

type BadgeProps = {
  /** Omit for a bare dot. */
  count?: number
  tone?: 'accent' | 'danger' | 'neutral'
  label?: string
}

export function Badge({ count, tone = 'accent', label }: BadgeProps) {
  const { colors } = useTheme()
  const bg = tone === 'danger' ? colors.danger : tone === 'neutral' ? colors.surfaceSunken : colors.accent
  const fg = tone === 'danger' ? colors.onDanger : tone === 'neutral' ? colors.text : colors.onAccent
  const a11y = label ?? (count !== undefined ? `${count} new` : 'New')

  if (count === undefined) {
    return (
      <View
        accessible
        accessibilityLabel={a11y}
        style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: bg }}
      />
    )
  }

  return (
    <View
      accessible
      accessibilityLabel={a11y}
      style={{
        minWidth: 20,
        height: 20,
        paddingHorizontal: 6,
        borderRadius: 10,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text variant="stat" style={{ color: fg, fontSize: 11, lineHeight: 14 }}>
        {count > 99 ? '99+' : count}
      </Text>
    </View>
  )
}
