import { View } from 'react-native'
import { useTheme } from '../../theme/use-theme'
import { Avatar } from './avatar'
import { Text } from './text'

type Person = { name: string; uri?: string | null }

type AvatarStackProps = {
  people: Person[]
  max?: number
  size?: number
}

export function AvatarStack({ people, max = 4, size = 28 }: AvatarStackProps) {
  const { colors } = useTheme()
  const shown = people.slice(0, max)
  const extra = people.length - shown.length
  const overlap = size * 0.32

  return (
    <View
      accessible
      accessibilityLabel={`${people.length} people: ${people.map((p) => p.name).join(', ')}`}
      style={{ flexDirection: 'row', alignItems: 'center' }}
    >
      {shown.map((p, i) => (
        <Avatar key={p.name} name={p.name} uri={p.uri} size={size} ring style={{ marginLeft: i === 0 ? 0 : -overlap }} />
      ))}
      {extra > 0 ? (
        <View
          style={{
            marginLeft: -overlap,
            minWidth: size + 4,
            height: size + 4,
            paddingHorizontal: 6,
            borderRadius: (size + 4) / 2,
            borderWidth: 2,
            borderColor: colors.surface,
            backgroundColor: colors.surfaceRaised,
            // Matches the avatar's ring + hairline.
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text variant="stat" style={{ fontSize: 11 }}>
            +{extra}
          </Text>
        </View>
      ) : null}
    </View>
  )
}
