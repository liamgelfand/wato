import { TopTabs } from 'expo-router/js-top-tabs'
import { TabBar } from '../../components/nav/tab-bar'
import { useSession } from '../../components/auth/auth-provider'

export default function TabLayout() {
  const session = useSession()
  // The gate redirects after first render, so tab screens must not mount (and call useCurrentUser) before sign-in.
  if (session.status !== 'signedIn') return null

  return (
    // Swipeable pager; the bar floats over the scenes so the feed video fills the screen behind it.
    <TopTabs
      tabBarPosition="bottom"
      tabBar={(props) => <TabBar {...props} />}
      // Lazy-mount, then keep mounted (scroll position survives); neighbours preload so a swipe never reveals a blank mount.
      screenOptions={{ lazy: true, lazyPreloadDistance: 1, swipeEnabled: true, animationEnabled: true }}
    >
      <TopTabs.Screen name="index" options={{ title: 'Feed' }} />
      <TopTabs.Screen name="explore" options={{ title: 'Browse' }} />
      <TopTabs.Screen name="chats" options={{ title: 'Chats' }} />
      <TopTabs.Screen name="profile" options={{ title: 'Profile' }} />
    </TopTabs>
  )
}
