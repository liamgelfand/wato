import type { ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'
import { router } from 'expo-router'
import { Pressable } from '../ui/pressable'

export const profilePath = (username: string) => `/user/${encodeURIComponent(username)}` as never

type Props = {
  user: { username: string; displayName?: string | null }
  children: ReactNode
  style?: StyleProp<ViewStyle>
}

/** Wraps a name/avatar so tapping it opens that user's public profile. */
export function UserLink({ user, children, style }: Props) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Open ${user.displayName || user.username}'s profile`}
      onPress={() => router.push(profilePath(user.username))}
      scaleTo={0.97}
      hapticOnPress={false}
      style={style}
    >
      {children}
    </Pressable>
  )
}
