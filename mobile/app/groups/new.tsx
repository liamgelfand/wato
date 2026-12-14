import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import { ScreenShell } from '../../components/screen-shell'
import { Button } from '../../components/ui/button'
import { Chip } from '../../components/ui/chip'
import { Text } from '../../components/ui/text'
import { TextField } from '../../components/ui/text-field'
import { describeError, fieldErrors } from '../../lib/api-v2/errors'
import { api } from '../../lib/auth/runtime'
import { haptic } from '../../theme/haptics'
import { spacing } from '../../theme/layout'

export default function NewGroupScreen() {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [isPublic, setPublic] = useState(false)
  const [crossCampus, setCrossCampus] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  async function submit() {
    const trimmed = name.trim()
    if (trimmed.length < 2) {
      haptic.warn()
      setErrors({ name: 'At least 2 characters' })
      return
    }
    setBusy(true)
    setErrors({})
    try {
      const group = await api.groups.create({
        name: trimmed,
        description: description.trim() || undefined,
        privacy: isPublic ? 'PUBLIC' : 'PRIVATE',
        allowCrossCampus: crossCampus,
      })
      haptic.post()
      router.replace(`/groups/${group.id}` as never)
    } catch (e) {
      haptic.error()
      const server = fieldErrors(e)
      setErrors(Object.keys(server).length ? server : { name: describeError(e) })
      setBusy(false)
    }
  }

  return (
    <ScreenShell
      back
      title="New group"
      footer={<Button label="Create group" size="lg" fullWidth loading={busy} onPress={submit} />}
    >
      <TextField label="Name" value={name} onChangeText={setName} maxLength={60} error={errors.name} autoFocus />
      <TextField
        label="Description (optional)"
        value={description}
        onChangeText={setDescription}
        maxLength={280}
        multiline
        error={errors.description}
      />
      <View style={styles.block}>
        <Text variant="label" tone="textMuted">
          Who can find it
        </Text>
        <View style={styles.chips}>
          <Chip label="Private" icon="lock-closed-outline" selected={!isPublic} onPress={() => setPublic(false)} />
          <Chip label="Public" icon="globe-outline" selected={isPublic} onPress={() => setPublic(true)} />
        </View>
        <Text variant="caption" tone="textMuted">
          {isPublic ? 'Anyone on your campus can join.' : 'People join by invite only.'}
        </Text>
      </View>
      <View style={styles.block}>
        <Text variant="label" tone="textMuted">
          Other campuses
        </Text>
        <View style={styles.chips}>
          <Chip label="My campus only" selected={!crossCampus} onPress={() => setCrossCampus(false)} />
          <Chip label="Allow other campuses" selected={crossCampus} onPress={() => setCrossCampus(true)} />
        </View>
      </View>
    </ScreenShell>
  )
}

const styles = StyleSheet.create({
  block: { gap: spacing.sm },
  chips: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
})
