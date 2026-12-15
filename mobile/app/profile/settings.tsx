import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { codeSchema } from '@wato/contracts'
import { useCurrentUser } from '../../components/auth/auth-provider'
import { LegalLinks } from '../../components/legal-links'
import { ScreenShell } from '../../components/screen-shell'
import { Button } from '../../components/ui/button'
import { Chip } from '../../components/ui/chip'
import { Card } from '../../components/ui/card'
import { Text } from '../../components/ui/text'
import { TextField } from '../../components/ui/text-field'
import { useToast } from '../../components/ui/toast'
import { describeError, isApiError } from '../../lib/api-v2/errors'
import { api, auth } from '../../lib/auth/runtime'
import { confirm } from '../../lib/confirm'
import { haptic } from '../../theme/haptics'
import { spacing } from '../../theme/layout'
import { useTheme } from '../../theme/use-theme'

export default function SettingsScreen() {
  const user = useCurrentUser()
  const toast = useToast()
  const { mode, setMode } = useTheme()
  const [stage, setStage] = useState<'idle' | 'code'>('idle')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)

  async function sendCode() {
    setBusy(true)
    setError(undefined)
    try {
      await api.users.requestDeleteCode()
      setStage('code')
      toast.show({ message: 'We emailed you a code.' })
    } catch (e) {
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  async function deleteAccount() {
    if (!codeSchema.safeParse(code).success) {
      haptic.warn()
      setError('Enter the 6-digit code')
      return
    }
    if (user.hasPassword && !password) {
      haptic.warn()
      setError('Enter your password')
      return
    }
    if (!(await confirm({ title: 'Delete your account?', message: 'This cannot be undone.', confirmLabel: 'Delete', destructive: true }))) return
    setBusy(true)
    setError(undefined)
    try {
      // Clears the session (secure store, memory, push token); the route gate then returns to onboarding.
      await auth.deleteAccount(code, user.hasPassword ? password : undefined)
      haptic.warn()
    } catch (e) {
      haptic.error()
      setError(isApiError(e) && e.status < 500 && e.status !== 429 ? 'The code or password is wrong.' : describeError(e))
      setBusy(false)
    }
  }

  return (
    <ScreenShell back title="Settings">
      <Card style={styles.block}>
        <Text variant="label" tone="textMuted">
          Appearance
        </Text>
        <View style={styles.chips}>
          {(['system', 'light', 'dark'] as const).map((m) => (
            <Chip key={m} label={m[0].toUpperCase() + m.slice(1)} selected={mode === m} onPress={() => setMode(m)} />
          ))}
        </View>
      </Card>
      <Card style={styles.block}>
        <Text variant="label" tone="textMuted">
          About
        </Text>
        <LegalLinks />
      </Card>
      <Button label="Log out" variant="secondary" fullWidth onPress={() => auth.signOut()} />
      <Card style={[styles.block, styles.danger]}>
        <Text variant="heading">Delete account</Text>
        <Text tone="textMuted">Removes your profile, friendships and group memberships. We email you a code to confirm.</Text>
        {stage === 'idle' ? (
          <Button label="Email me a code" variant="destructive" fullWidth loading={busy} onPress={sendCode} />
        ) : (
          <>
            <TextField
              label="Code"
              value={code}
              onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
              keyboardType="number-pad"
              autoComplete="one-time-code"
              maxLength={6}
              error={user.hasPassword ? undefined : error}
            />
            {user.hasPassword ? (
              <TextField label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" error={error} />
            ) : null}
            <Button label="Delete my account" variant="destructive" fullWidth loading={busy} onPress={deleteAccount} />
          </>
        )}
      </Card>
    </ScreenShell>
  )
}

const styles = StyleSheet.create({
  block: { gap: spacing.md, padding: spacing.md, marginBottom: spacing.md },
  danger: { marginTop: spacing.md },
  chips: { flexDirection: 'row', gap: spacing.sm },
})
