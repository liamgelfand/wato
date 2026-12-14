import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { View, ActivityIndicator } from 'react-native'
import {
  useFonts,
  DMSans_400Regular,
  DMSans_500Medium,
  DMSans_600SemiBold,
  DMSans_700Bold,
  DMSans_800ExtraBold,
} from '@expo-google-fonts/dm-sans'
import {
  useFonts as useDisplayFonts,
  BricolageGrotesque_700Bold,
  BricolageGrotesque_800ExtraBold,
} from '@expo-google-fonts/bricolage-grotesque'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { DeviceFrame } from '../components/device-frame'
import { ToastProvider } from '../components/ui/toast'
import { ThemeProvider, useTheme } from '../theme/use-theme'
import { darkColors } from '../theme/colors'

function AppShell() {
  const { colors, isDark } = useTheme()

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} translucent />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background, flex: 1 },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="login" />
        <Stack.Screen name="onboarding" />
        <Stack.Screen name="create" options={{ presentation: 'modal' }} />
        <Stack.Screen
          name="capture"
          options={{ presentation: 'fullScreenModal', animation: 'slide_from_bottom', gestureEnabled: false }}
        />
        <Stack.Screen
          name="clip/[id]"
          options={{ presentation: 'fullScreenModal', animation: 'fade_from_bottom' }}
        />
        <Stack.Screen name="gallery" options={{ animation: 'fade' }} />
        <Stack.Screen name="challenge/[id]" />
        <Stack.Screen name="attempt/[id]" />
        <Stack.Screen name="messages/[threadId]" />
        <Stack.Screen name="messages/new" />
        <Stack.Screen name="profile/completed" />
        <Stack.Screen name="profile/created" />
        <Stack.Screen name="profile/edit" />
        <Stack.Screen name="profile/settings" />
        <Stack.Screen name="profile/notifications" />
      </Stack>
    </>
  )
}

export default function RootLayout() {
  const [textFontsLoaded] = useFonts({
    DMSans_400Regular,
    DMSans_500Medium,
    DMSans_600SemiBold,
    DMSans_700Bold,
    DMSans_800ExtraBold,
  })
  const [displayFontsLoaded] = useDisplayFonts({
    BricolageGrotesque_700Bold,
    BricolageGrotesque_800ExtraBold,
  })

  if (!textFontsLoaded || !displayFontsLoaded) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: darkColors.surface }}>
        <ActivityIndicator color={darkColors.accent} />
      </View>
    )
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <ToastProvider>
            <DeviceFrame>
              <AppShell />
            </DeviceFrame>
          </ToastProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}
