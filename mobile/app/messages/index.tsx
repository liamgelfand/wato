import { Redirect } from 'expo-router'

/** The message list is the Chats tab now. */
export default function MessagesIndexRoute() {
  return <Redirect href={'/chats' as never} />
}
