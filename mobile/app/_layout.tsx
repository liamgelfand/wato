import { useEffect } from 'react'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import * as SystemUI from 'expo-system-ui'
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
import { AuthGate } from '../components/auth/auth-provider'
import { DeviceFrame } from '../components/device-frame'
import { ToastProvider } from '../components/ui/toast'
import { ThemeProvider, useTheme } from '../theme/use-theme'
import { darkColors } from '../theme/colors'

function AppShell() {
  const { colors, isDark } = useTheme()

  // Root window color: no black fallback behind the content on either platform.
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.background)
  }, [colors.background])

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background, flex: 1 },
          animation: 'slide_from_right',
          // Edge-swipe back (iOS: from anywhere on the screen). Modals drag down natively.
          gestureEnabled: true,
          fullScreenGestureEnabled: true,
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="login" />
        <Stack.Screen name="onboarding" options={{ animation: 'fade' }} />
        <Stack.Screen name="signup" />
        <Stack.Screen name="verify-email" />
        <Stack.Screen name="age-confirm" options={{ gestureEnabled: false }} />
        <Stack.Screen name="edu-verify" />
        <Stack.Screen name="people/index" />
        <Stack.Screen name="people/blocked" />
        <Stack.Screen name="messages/index" />
        <Stack.Screen name="messages/[id]" />
        <Stack.Screen name="user/[username]" />
        <Stack.Screen name="groups/new" options={{ presentation: 'modal' }} />
        <Stack.Screen name="groups/join" options={{ presentation: 'modal' }} />
        <Stack.Screen name="groups/[id]" />
        <Stack.Screen
          name="capture"
          options={{ presentation: 'fullScreenModal', animation: 'slide_from_bottom', gestureEnabled: false }}
        />
        <Stack.Screen
          name="clip/[id]"
          options={{ presentation: 'fullScreenModal', animation: 'fade_from_bottom' }}
        />
        <Stack.Screen name="dare/new" options={{ presentation: 'modal' }} />
        <Stack.Screen name="challenge/[id]" />
        <Stack.Screen name="d/[id]" options={{ animation: 'fade' }} />
        <Stack.Screen name="gallery" options={{ animation: 'fade' }} />
        <Stack.Screen name="profile/edit" />
        <Stack.Screen name="profile/settings" />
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
              <AuthGate>
                <AppShell />
              </AuthGate>
            </DeviceFrame>
          </ToastProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}
