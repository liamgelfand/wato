import { Tabs } from 'expo-router'
import { TabBar } from '../../components/nav/tab-bar'

export default function TabLayout() {
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ headerShown: false, lazy: true }}
    >
      <Tabs.Screen name="index" options={{ title: 'Feed' }} />
      <Tabs.Screen name="explore" options={{ title: 'Dares' }} />
      <Tabs.Screen name="friends" options={{ title: 'Groups' }} />
      <Tabs.Screen name="profile" options={{ title: 'You' }} />
      {/* Not tabs: reachable by link, rendered by the custom bar only if listed. */}
      <Tabs.Screen name="messages" options={{ href: null }} />
      <Tabs.Screen name="activity" options={{ href: null }} />
    </Tabs>
  )
}
