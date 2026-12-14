import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import { updateProfileRequestSchema, type UpdateProfileRequest } from '@wato/contracts'
import { useCurrentUser } from '../../components/auth/auth-provider'
import { ScreenShell } from '../../components/screen-shell'
import { Button } from '../../components/ui/button'
import { Chip } from '../../components/ui/chip'
import { Text } from '../../components/ui/text'
import { TextField } from '../../components/ui/text-field'
import { useToast } from '../../components/ui/toast'
import { describeError, fieldErrors, isApiError } from '../../lib/api-v2/errors'
import { api, session } from '../../lib/auth/runtime'
import { haptic } from '../../theme/haptics'
import { spacing } from '../../theme/layout'

export default function EditProfileScreen() {
  const user = useCurrentUser()
  const toast = useToast()
  const [username, setUsername] = useState(user.username)
  const [displayName, setDisplayName] = useState(user.displayName ?? '')
  const [bio, setBio] = useState(user.bio ?? '')
  const [isPrivate, setPrivate] = useState(user.isPrivate)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  async function save() {
    // Send only what changed; the API rejects unknown keys and rate-limits updates.
    const patch: UpdateProfileRequest = {}
    if (username.trim() !== user.username) patch.username = username.trim()
    if ((displayName.trim() || null) !== user.displayName) patch.displayName = displayName.trim() || null
    if ((bio.trim() || null) !== user.bio) patch.bio = bio.trim() || null
    if (isPrivate !== user.isPrivate) patch.isPrivate = isPrivate
    if (!Object.keys(patch).length) return router.back()

    const parsed = updateProfileRequestSchema.safeParse(patch)
    if (!parsed.success) {
      haptic.warn()
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])))
      return
    }
    setBusy(true)
    setErrors({})
    try {
      await session.updateUser(await api.users.updateMe(parsed.data))
      haptic.post()
      toast.show({ message: 'Profile saved', tone: 'success' })
      router.back()
    } catch (e) {
      haptic.error()
      if (isApiError(e) && e.code === 'USERNAME_TAKEN') setErrors({ username: 'That username is taken' })
      else if (Object.keys(fieldErrors(e)).length) setErrors(fieldErrors(e))
      else toast.show({ message: describeError(e), tone: 'error' })
      setBusy(false)
    }
  }

  return (
    <ScreenShell back title="Edit profile" footer={<Button label="Save" size="lg" fullWidth loading={busy} onPress={save} />}>
      <TextField label="Username" icon="at-outline" value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} maxLength={30} error={errors.username} />
      <TextField label="Display name" value={displayName} onChangeText={setDisplayName} maxLength={60} error={errors.displayName} />
      <TextField label="Bio" value={bio} onChangeText={setBio} maxLength={280} multiline error={errors.bio} />
      <View style={styles.block}>
        <Text variant="label" tone="textMuted">
          Who can see your profile details
        </Text>
        <View style={styles.chips}>
          <Chip label="Everyone" icon="globe-outline" selected={!isPrivate} onPress={() => setPrivate(false)} />
          <Chip label="Friends only" icon="lock-closed-outline" selected={isPrivate} onPress={() => setPrivate(true)} />
        </View>
      </View>
    </ScreenShell>
  )
}

const styles = StyleSheet.create({
  block: { gap: spacing.sm },
  chips: { flexDirection: 'row', gap: spacing.sm },
})
