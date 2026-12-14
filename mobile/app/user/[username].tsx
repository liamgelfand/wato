import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { ScreenShell } from '../../components/screen-shell'
import { ErrorState } from '../../components/state-views'
import { Avatar } from '../../components/ui/avatar'
import { Tag } from '../../components/people/tag'
import { Button } from '../../components/ui/button'
import { Skeleton } from '../../components/ui/skeleton'
import { Text } from '../../components/ui/text'
import { useToast } from '../../components/ui/toast'
import { useResource } from '../../hooks/use-resource'
import { describeError, isApiError } from '../../lib/api-v2/errors'
import { api } from '../../lib/auth/runtime'
import { confirm } from '../../lib/confirm'
import { haptic } from '../../theme/haptics'
import { spacing } from '../../theme/layout'

export default function UserProfileScreen() {
  const { username } = useLocalSearchParams<{ username: string }>()
  const toast = useToast()
  const profile = useResource(() => api.users.byUsername(String(username)), [username])
  const [busy, setBusy] = useState(false)
  const p = profile.data

  async function addFriend() {
    if (!p) return
    setBusy(true)
    try {
      await api.friends.sendRequest(p.username)
      haptic.post()
      profile.setData((prev) => prev && { ...prev, friendship: 'REQUEST_SENT' })
    } catch (e) {
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  async function block() {
    if (!p) return
    if (!(await confirm({ title: `Block @${p.username}?`, message: "They won't be able to find you, and any friendship or request ends.", confirmLabel: 'Block', destructive: true }))) return
    setBusy(true)
    try {
      await api.blocks.block(p.id)
      haptic.warn()
      toast.show({ message: `Blocked @${p.username}` })
      router.back()
    } catch (e) {
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
      setBusy(false)
    }
  }

  if (profile.loading && !p) {
    return (
      <ScreenShell back>
        <Skeleton width={88} height={88} radius={44} />
        <Skeleton width="50%" height={24} />
        <Skeleton width="30%" height={14} />
      </ScreenShell>
    )
  }
  if (!p) {
    // The API answers 404 for missing, deleted and blocked users alike.
    const gone = isApiError(profile.error) && profile.error.status === 404
    return (
      <ScreenShell back>
        {gone ? <Text variant="heading">This profile isn't available.</Text> : <ErrorState error={profile.error} onRetry={profile.reload} />}
      </ScreenShell>
    )
  }

  const name = p.displayName || p.username
  return (
    <ScreenShell back>
      <View style={styles.head}>
        <Avatar name={name} uri={p.avatarUrl} size={88} />
        <View style={styles.names}>
          <Text variant="title">{name}</Text>
          <Text tone="textMuted">@{p.username}</Text>
        </View>
        <View style={styles.badges}>
          {p.campus ? <Tag label={p.campus.name} /> : null}
          {p.isPrivate ? <Tag label="Private" /> : null}
        </View>
      </View>
      {p.bio ? <Text>{p.bio}</Text> : null}
      {p.friendship === 'NONE' ? <Button label="Add friend" icon="person-add-outline" size="lg" fullWidth loading={busy} onPress={addFriend} /> : null}
      {p.friendship === 'REQUEST_SENT' ? <Button label="Request sent" variant="secondary" size="lg" fullWidth disabled /> : null}
      {p.friendship === 'REQUEST_RECEIVED' ? <Button label="Review their request" size="lg" fullWidth onPress={() => router.push('/people')} /> : null}
      {p.friendship === 'FRIENDS' ? <Button label="Friends" icon="checkmark" variant="secondary" size="lg" fullWidth disabled /> : null}
      <Button label="Block" variant="ghost" fullWidth disabled={busy} onPress={block} />
    </ScreenShell>
  )
}

const styles = StyleSheet.create({
  head: { gap: spacing.md, alignItems: 'flex-start' },
  names: { gap: 2 },
  badges: { flexDirection: 'row', gap: spacing.sm },
})
