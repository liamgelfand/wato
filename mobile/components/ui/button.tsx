import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { useTheme } from '../../theme/use-theme'
import { MIN_TOUCH, radii, spacing } from '../../theme/layout'
import { continuous } from '../../theme/surface'
import { Icon, type IconName } from './icon'
import { Pressable, type AppPressableProps } from './pressable'
import { Text } from './text'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive'

type ButtonProps = Omit<AppPressableProps, 'style' | 'children'> & {
  label: string
  loading?: boolean
  variant?: ButtonVariant
  size?: 'md' | 'lg'
  icon?: IconName
  fullWidth?: boolean
  style?: StyleProp<ViewStyle>
}

export function Button({
  label,
  loading,
  variant = 'primary',
  size = 'md',
  icon,
  fullWidth,
  disabled,
  style,
  onPress,
  ...props
}: ButtonProps) {
  const { colors } = useTheme()
  const isDisabled = disabled || loading

  const palette = {
    primary: { bg: colors.accent, fg: colors.onAccent, border: 'transparent' },
    secondary: { bg: colors.surfaceRaised, fg: colors.text, border: colors.borderControl },
    ghost: { bg: 'transparent', fg: colors.accentText, border: colors.borderControl },
    destructive: { bg: colors.danger, fg: colors.onDanger, border: 'transparent' },
  }[variant]

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!isDisabled, busy: !!loading }}
      disabled={isDisabled}
      onPress={onPress}
      style={[
        styles.base,
        size === 'lg' && styles.lg,
        fullWidth && styles.full,
        { backgroundColor: palette.bg, borderColor: palette.border },
        isDisabled && styles.disabled,
        style,
      ]}
      {...props}
    >
      {loading ? (
        <ActivityIndicator color={palette.fg} />
      ) : (
        <View style={styles.row}>
          {icon ? <Icon name={icon} size={size === 'lg' ? 22 : 20} color={palette.fg} /> : null}
          <Text variant={size === 'lg' ? 'bodyStrong' : 'label'} style={{ color: palette.fg }} numberOfLines={1}>
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: {
    minHeight: MIN_TOUCH + 4,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    ...continuous,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg - 4,
  },
  lg: { minHeight: 56, borderRadius: radii.md },
  full: { alignSelf: 'stretch' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  disabled: { opacity: 0.45 },
})
