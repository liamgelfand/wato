import { Redirect, useLocalSearchParams } from 'expo-router'

/** Universal/app link target for shared clips (https://…/d/[id]): open the clip detail. */
export default function SharedClipRoute() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return <Redirect href={{ pathname: '/clip/[id]', params: { id: String(id) } }} />
}
