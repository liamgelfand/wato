import { Redirect } from 'expo-router'

/** The old Groups tab lived at /friends; keep links to it working. */
export default function LegacyFriendsRoute() {
  return <Redirect href={'/chats' as never} />
}
