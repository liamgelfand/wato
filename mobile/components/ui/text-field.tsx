import { useState } from 'react'
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native'
import { useTheme } from '../../theme/use-theme'
import { MIN_TOUCH, radii, spacing } from '../../theme/layout'
import { continuous } from '../../theme/surface'
import { fontFamily } from '../../theme/typography'
import { Icon, type IconName } from './icon'
import { Text } from './text'

type TextFieldProps = Omit<TextInputProps, 'style'> & {
  label: string
  helper?: string
  error?: string
  icon?: IconName
}

export function TextField({ label, helper, error, icon, onFocus, onBlur, ...rest }: TextFieldProps) {
  const { colors } = useTheme()
  const [focused, setFocused] = useState(false)
  const borderColor = error ? colors.danger : focused ? colors.borderSelected : colors.borderInput

  return (
    <View style={styles.wrap}>
      <Text variant="label" tone="textMuted">
        {label}
      </Text>
      <View style={[styles.field, { backgroundColor: colors.surfaceRaised, borderColor, borderWidth: focused || error ? 2 : 1 }]}>
        {icon ? <Icon name={icon} size={20} color={colors.textMuted} /> : null}
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={colors.textFaint}
          selectionColor={colors.accent}
          maxFontSizeMultiplier={1.5}
          onFocus={(e) => {
            setFocused(true)
            onFocus?.(e)
          }}
          onBlur={(e) => {
            setFocused(false)
            onBlur?.(e)
          }}
          style={[styles.input, { color: colors.text }]}
          {...rest}
        />
      </View>
      {error ? (
        <Text variant="caption" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : helper ? (
        <Text variant="caption" tone="textMuted">
          {helper}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs + 2 },
  field: {
    minHeight: MIN_TOUCH + 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md - 2,
    borderRadius: radii.md,
    ...continuous,
  },
  input: {
    flex: 1,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    paddingVertical: spacing.sm + 2,
  },
})
