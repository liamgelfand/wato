import { useEffect, useState } from 'react'
import { router } from 'expo-router'
import { codeSchema } from '@wato/contracts'
import { ScreenShell } from '../components/screen-shell'
import { Button } from '../components/ui/button'
import { useToast } from '../components/ui/toast'
import { TextField } from '../components/ui/text-field'
import { describeError, isApiError } from '../lib/api-v2/errors'
import { pendingRegistration } from '../lib/auth/pending'
import { auth } from '../lib/auth/runtime'
import { haptic } from '../theme/haptics'

const RESEND_COOLDOWN_S = 60

export default function VerifyEmailScreen() {
  const toast = useToast()
  const pending = pendingRegistration.get()
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const [wait, setWait] = useState(RESEND_COOLDOWN_S)

  useEffect(() => {
    if (wait <= 0) return
    const t = setTimeout(() => setWait((w) => w - 1), 1000)
    return () => clearTimeout(t)
  }, [wait])

  // Nothing to verify (cold start, or the registration was lost): back to the form.
  useEffect(() => {
    if (!pending) router.replace('/signup')
  }, [pending])
  if (!pending) return null

  async function submit() {
    if (!codeSchema.safeParse(code).success) {
      haptic.warn()
      setError('Enter the 6-digit code')
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      await auth.verifyEmail(pending!.email, code, pending!.password)
      pendingRegistration.clear()
      haptic.post()
    } catch (e) {
      haptic.error()
      setError(isApiError(e) && e.status < 500 && e.status !== 429 ? 'That code is wrong or expired.' : describeError(e))
    } finally {
      setBusy(false)
    }
  }

  async function resend() {
    // Registering again with the same credentials sends a fresh code once the cooldown has passed.
    toast.show({ message: 'Go back and tap Continue again to get a new code.' })
    router.back()
  }

  return (
    <ScreenShell
      back
      title="Check your email"
      subtitle={`We sent a 6-digit code to ${pending.email}.`}
      footer={
        <>
          <Button label="Verify" size="lg" fullWidth loading={busy} onPress={submit} />
          <Button
            label={wait > 0 ? `Need a new code? Wait ${wait}s` : 'Need a new code?'}
            variant="ghost"
            fullWidth
            disabled={wait > 0}
            onPress={resend}
          />
        </>
      }
    >
      <TextField
        label="Code"
        icon="keypad-outline"
        value={code}
        onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        maxLength={6}
        autoFocus
        error={error}
        onSubmitEditing={submit}
      />
    </ScreenShell>
  )
}
