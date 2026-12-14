import { useState } from 'react'
import { router } from 'expo-router'
import { codeSchema, emailSchema } from '@wato/contracts'
import { ScreenShell } from '../components/screen-shell'
import { Button } from '../components/ui/button'
import { TextField } from '../components/ui/text-field'
import { useToast } from '../components/ui/toast'
import { api, auth } from '../lib/auth/runtime'
import { describeError, isApiError } from '../lib/api-v2/errors'
import { haptic } from '../theme/haptics'

/** Optional campus verification: email a code to a .edu address, then enter it. */
export default function EduVerifyScreen() {
  const toast = useToast()
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)

  async function send() {
    if (!emailSchema.safeParse(email.trim()).success) {
      haptic.warn()
      setError('Enter a valid email')
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      await api.auth.eduSend(email.trim())
      setSent(true)
      toast.show({ message: 'Code sent. Check your inbox.', tone: 'success' })
    } catch (e) {
      haptic.error()
      setError(describeError(e))
    } finally {
      setBusy(false)
    }
  }

  async function verify() {
    if (!codeSchema.safeParse(code).success) {
      haptic.warn()
      setError('Enter the 6-digit code')
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      await api.auth.eduVerify(email.trim(), code)
      await auth.refreshProfile()
      haptic.post()
      toast.show({ message: 'Campus verified', tone: 'success' })
      router.back()
    } catch (e) {
      haptic.error()
      setError(isApiError(e) && e.status < 500 && e.status !== 429 ? 'That code is wrong or expired.' : describeError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ScreenShell
      back
      title="Verify your campus"
      subtitle="Use your school email to join your campus. We only use it to confirm the domain."
      footer={
        sent ? (
          <>
            <Button label="Verify" size="lg" fullWidth loading={busy} onPress={verify} />
            <Button label="Use a different email" variant="ghost" fullWidth onPress={() => { setSent(false); setCode(''); setError(undefined) }} />
          </>
        ) : (
          <Button label="Send code" size="lg" fullWidth loading={busy} onPress={send} />
        )
      }
    >
      <TextField
        label="Campus email"
        icon="school-outline"
        value={email}
        onChangeText={setEmail}
        editable={!sent}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        error={sent ? undefined : error}
      />
      {sent ? (
        <TextField
          label="Code"
          icon="keypad-outline"
          value={code}
          onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          maxLength={6}
          autoFocus
          error={error}
          onSubmitEditing={verify}
        />
      ) : null}
    </ScreenShell>
  )
}
