import { StyleSheet, View } from 'react-native'
import { useTheme } from '../../theme/use-theme'

export function Divider({ inset = 0 }: { inset?: number }) {
  const { colors } = useTheme()
  return (
    <View
      accessible={false}
      importantForAccessibility="no"
      style={{ height: StyleSheet.hairlineWidth, marginLeft: inset, backgroundColor: colors.borderSubtle }}
    />
  )
}
