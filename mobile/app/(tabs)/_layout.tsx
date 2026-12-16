import { Tabs } from 'expo-router'
import { TabBar } from '../../components/nav/tab-bar'
import { useSession } from '../../components/auth/auth-provider'

export default function TabLayout() {
  const session = useSession()
  // The gate redirects after first render, so tab screens must not mount (and call useCurrentUser) before sign-in.
  if (session.status !== 'signedIn') return null

  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ headerShown: false, lazy: true }}
    >
      <Tabs.Screen name="index" options={{ title: 'Feed' }} />
      <Tabs.Screen name="explore" options={{ title: 'Dares' }} />
      <Tabs.Screen name="friends" options={{ title: 'Groups' }} />
      <Tabs.Screen name="profile" options={{ title: 'You' }} />
    </Tabs>
  )
}
