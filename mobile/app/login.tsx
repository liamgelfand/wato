import { useState } from 'react'
import { router } from 'expo-router'
import { loginRequestSchema } from '@wato/contracts'
import { SocialButtons } from '../components/auth/social-buttons'
import { ScreenShell } from '../components/screen-shell'
import { Button } from '../components/ui/button'
import { TextField } from '../components/ui/text-field'
import { describeError, isApiError } from '../lib/api-v2/errors'
import { auth } from '../lib/auth/runtime'
import { pendingRegistration } from '../lib/auth/pending'
import { haptic } from '../theme/haptics'

export default function LoginScreen() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)

  async function submit() {
    const parsed = loginRequestSchema.safeParse({ email: email.trim(), password })
    if (!parsed.success) {
      haptic.warn()
      setError('Enter your email and password.')
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      await auth.login(parsed.data.email, password)
      haptic.post()
      // The auth gate moves us to the app once the session is set.
    } catch (e) {
      haptic.error()
      if (isApiError(e) && e.code === 'EMAIL_NOT_VERIFIED') {
        pendingRegistration.set({ email: parsed.data.email, password })
        router.push('/verify-email')
        return
      }
      setError(isApiError(e) && e.status === 401 ? 'Wrong email or password.' : describeError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ScreenShell
      back
      title="Welcome back"
      footer={<Button label="Log in" size="lg" fullWidth loading={busy} onPress={submit} />}
    >
      <TextField
        label="Email"
        icon="mail-outline"
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        textContentType="emailAddress"
      />
      <TextField
        label="Password"
        icon="lock-closed-outline"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
        error={error}
        onSubmitEditing={submit}
      />
      <SocialButtons />
      <Button label="New here? Create an account" variant="ghost" fullWidth onPress={() => router.replace('/signup')} />
    </ScreenShell>
  )
}
