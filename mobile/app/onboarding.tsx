import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import Animated, { FadeIn, FadeOut, useReducedMotion } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SocialButtons } from '../components/auth/social-buttons'
import { LegalConsent } from '../components/legal-links'
import { Button } from '../components/ui/button'
import { Text } from '../components/ui/text'
import { useTheme } from '../theme/use-theme'
import { haptic } from '../theme/haptics'
import { radii, spacing } from '../theme/layout'

const STEPS = [
  { title: 'Dare your friends.', body: 'Film it, post it, and let your people react. Dares run on the clip, not the chat.' },
  { title: 'Your people, your rules.', body: 'Add friends, make groups for your crew or campus, and block anyone who spoils it.' },
  { title: '18+ only.', body: 'Wato is for adults. We ask your date of birth once, and a .edu email unlocks your campus.' },
]

export default function OnboardingScreen() {
  const { colors } = useTheme()
  const insets = useSafeAreaInsets()
  const reduced = useReducedMotion()
  const [index, setIndex] = useState(0)
  const last = index === STEPS.length - 1
  const step = STEPS[index]

  return (
    <View style={[styles.root, { backgroundColor: colors.surface, paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.md }]}>
      <View style={styles.top}>
        <Text variant="overline" tone="accentText">
          WATO
        </Text>
        {!last ? (
          <Button label="Skip" variant="ghost" onPress={() => setIndex(STEPS.length - 1)} />
        ) : null}
      </View>

      <Animated.View
        key={index}
        entering={reduced ? undefined : FadeIn.duration(220)}
        exiting={reduced ? undefined : FadeOut.duration(120)}
        style={styles.copy}
      >
        <Text variant="hero">{step.title}</Text>
        <Text variant="body" tone="textMuted">
          {step.body}
        </Text>
      </Animated.View>

      <View style={styles.dots} accessibilityLabel={`Step ${index + 1} of ${STEPS.length}`}>
        {STEPS.map((_, i) => (
          <View
            key={i}
            style={[styles.dot, { backgroundColor: i === index ? colors.accent : colors.borderStrong, width: i === index ? 24 : 8 }]}
          />
        ))}
      </View>

      {last ? (
        <View style={styles.actions}>
          <Button label="Sign up with email" size="lg" fullWidth onPress={() => router.push('/signup')} />
          <SocialButtons />
          <Button label="I already have an account" variant="ghost" fullWidth onPress={() => router.push('/login')} />
          <LegalConsent />
        </View>
      ) : (
        <Button
          label="Next"
          size="lg"
          fullWidth
          icon="arrow-forward"
          onPress={() => {
            haptic.select()
            setIndex(index + 1)
          }}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: spacing.lg, gap: spacing.lg },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 },
  copy: { flex: 1, justifyContent: 'center', gap: spacing.md },
  dots: { flexDirection: 'row', gap: spacing.xs + 2 },
  dot: { height: 8, borderRadius: radii.full },
  actions: { gap: spacing.sm },
})
