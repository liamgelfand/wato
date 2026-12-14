import type { ComponentProps } from 'react'
import { Ionicons } from '@expo/vector-icons'

// Ionicons is the single icon set. Use outline for idle, filled for active/selected.
export type IconName = ComponentProps<typeof Ionicons>['name']

type IconProps = {
  name: IconName
  size?: number
  color: string
}

export function Icon({ name, size = 22, color }: IconProps) {
  return <Ionicons name={name} size={size} color={color} accessible={false} />
}
