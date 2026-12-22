import { Redirect } from 'expo-router'

/** Groups live inside Chats now. */
export default function GroupsIndexRoute() {
  return <Redirect href={'/chats' as never} />
}
