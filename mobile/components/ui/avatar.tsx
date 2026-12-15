import { useState } from 'react'
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { avatarText, avatarTones } from '../../theme/colors'
import { fontFamily } from '../../theme/typography'
import { useTheme } from '../../theme/use-theme'
import { Text } from './text'

type AvatarProps = {
  name: string
  uri?: string | null
  size?: number
  /** Ring in the surface color, used when avatars overlap. */
  ring?: boolean
  style?: StyleProp<ViewStyle>
}

function hash(value: string) {
  let h = 0
  for (let i = 0; i < value.length; i++) h = (h * 31 + value.charCodeAt(i)) | 0
  return Math.abs(h)
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  const first = parts[0][0]
  const last = parts.length > 1 ? parts[parts.length - 1][0] : ''
  return (first + last).toUpperCase()
}

export function Avatar({ name, uri, size = 40, ring, style }: AvatarProps) {
  const { colors } = useTheme()
  const [failed, setFailed] = useState(false)
  const showImage = !!uri && !failed
  const ringWidth = ring ? 2 : 0
  const outer = size + ringWidth * 2

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`${name} avatar`}
      style={[
        {
          width: outer,
          height: outer,
          borderRadius: outer / 2,
          borderWidth: ringWidth,
          borderColor: colors.surface,
          backgroundColor: avatarTones[hash(name) % avatarTones.length],
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        },
        style,
      ]}
    >
      {showImage ? (
        <Image source={{ uri }} style={StyleSheet.absoluteFill} onError={() => setFailed(true)} />
      ) : (
        <Text
          allowFontScaling={false}
          style={{ color: avatarText, fontFamily: fontFamily.display, fontSize: size * 0.38, lineHeight: size * 0.46 }}
        >
          {initials(name)}
        </Text>
      )}
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { borderRadius: size / 2, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.borderControl }]}
      />
    </View>
  )
}
