import { useState } from 'react'
import { ScreenShell } from '../components/screen-shell'
import { Button } from '../components/ui/button'
import { TextField } from '../components/ui/text-field'
import { describeError, isApiError } from '../lib/api-v2/errors'
import { checkDateOfBirth, dobMessage, maskDob } from '../lib/auth/age'
import { auth } from '../lib/auth/runtime'
import { haptic } from '../theme/haptics'

/** For accounts created before the age gate: friends and groups stay locked until this is done. */
export default function AgeConfirmScreen() {
  const [dob, setDob] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)

  async function submit() {
    const check = checkDateOfBirth(dob)
    if (!check.ok) {
      haptic.warn()
      setError(dobMessage(check.reason))
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      await auth.confirmAge(check.dob)
      haptic.post()
    } catch (e) {
      haptic.error()
      setError(isApiError(e) && e.code === 'UNDERAGE' ? dobMessage('underage') : describeError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ScreenShell
      title="Confirm your age"
      subtitle="Wato is for people 18 and over. Enter your date of birth to keep using friends and groups."
      footer={
        <>
          <Button label="Confirm" size="lg" fullWidth loading={busy} onPress={submit} />
          <Button label="Log out" variant="ghost" fullWidth onPress={() => auth.signOut()} />
        </>
      }
    >
      <TextField
        label="Date of birth"
        icon="calendar-outline"
        value={dob}
        onChangeText={(t) => setDob(maskDob(t))}
        placeholder="YYYY-MM-DD"
        keyboardType="number-pad"
        maxLength={10}
        error={error}
        autoFocus
      />
    </ScreenShell>
  )
}
