import { useState } from 'react'
import { router, useLocalSearchParams } from 'expo-router'
import { ScreenShell } from '../../components/screen-shell'
import { Button } from '../../components/ui/button'
import { TextField } from '../../components/ui/text-field'
import { describeError, isApiError } from '../../lib/api-v2/errors'
import { api } from '../../lib/auth/runtime'
import { haptic } from '../../theme/haptics'

/** Opened by `wato://groups/join?token=...` or by pasting a code. */
export default function JoinGroupScreen() {
  const params = useLocalSearchParams<{ token?: string }>()
  const [token, setToken] = useState(typeof params.token === 'string' ? params.token : '')
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)

  async function submit() {
    const value = token.trim()
    if (value.length < 16) {
      haptic.warn()
      setError('That invite code looks too short')
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      const group = await api.groups.joinWithToken(value)
      haptic.post()
      router.replace(`/groups/${group.id}` as never)
    } catch (e) {
      haptic.error()
      setError(isApiError(e) && e.status === 404 ? 'This invite is invalid or has expired.' : describeError(e))
      setBusy(false)
    }
  }

  return (
    <ScreenShell
      back
      title="Join a group"
      subtitle="Paste the invite code someone shared with you."
      footer={<Button label="Join" size="lg" fullWidth loading={busy} onPress={submit} />}
    >
      <TextField
        label="Invite code"
        icon="link-outline"
        value={token}
        onChangeText={setToken}
        autoCapitalize="none"
        autoCorrect={false}
        error={error}
        onSubmitEditing={submit}
      />
    </ScreenShell>
  )
}
