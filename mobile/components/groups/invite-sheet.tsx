import { useState } from 'react'
import { Share, StyleSheet, View } from 'react-native'
import { Button } from '../ui/button'
import { Sheet } from '../ui/sheet'
import { Text } from '../ui/text'
import { useToast } from '../ui/toast'
import { useResource } from '../../hooks/use-resource'
import { describeError } from '../../lib/api-v2/errors'
import type { CreatedInvite } from '../../lib/api-v2/endpoints'
import { api } from '../../lib/auth/runtime'
import { haptic } from '../../theme/haptics'
import { spacing } from '../../theme/layout'

type Props = { visible: boolean; onClose: () => void; groupId: string; groupName: string }

/** ADMIN+: mint an invite link (the token is only ever shown once) and revoke active ones. */
export function InviteSheet({ visible, onClose, groupId, groupName }: Props) {
  const toast = useToast()
  const [creating, setCreating] = useState(false)
  const [fresh, setFresh] = useState<CreatedInvite | null>(null)
  const invites = useResource(() => (visible ? api.groups.invites(groupId).then((r) => r.items) : Promise.resolve([])), [visible, groupId])

  async function create() {
    setCreating(true)
    try {
      const invite = await api.groups.createInvite(groupId, { expiresInHours: 72 })
      setFresh(invite)
      haptic.post()
      void invites.reload()
    } catch (e) {
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    } finally {
      setCreating(false)
    }
  }

  async function share(token: string) {
    try {
      await Share.share({ message: `Join ${groupName} on Wato: wato://groups/join?token=${encodeURIComponent(token)}` })
    } catch {
      // Dismissing the share sheet is not an error.
    }
  }

  async function revoke(id: string) {
    try {
      await api.groups.revokeInvite(groupId, id)
      invites.setData((prev) => prev?.filter((i) => i.id !== id))
      haptic.select()
    } catch (e) {
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    }
  }

  return (
    <Sheet visible={visible} onClose={() => { setFresh(null); onClose() }} title="Invite people">
      <View style={styles.body}>
        {fresh ? (
          <View style={styles.body}>
            <Text tone="textMuted">Share this link now. For safety, the code can't be shown again.</Text>
            <Text variant="bodyStrong" selectable>
              {fresh.token}
            </Text>
            <Button label="Share invite" icon="share-outline" size="lg" fullWidth onPress={() => share(fresh.token)} />
          </View>
        ) : (
          <Button label="Create invite link" icon="link-outline" size="lg" fullWidth loading={creating} onPress={create} />
        )}
        {invites.data?.length ? (
          <View style={styles.body}>
            <Text variant="overline" tone="textMuted">
              Active invites
            </Text>
            {invites.data.map((i) => (
              <View key={i.id} style={styles.row}>
                <Text variant="caption" tone="textMuted" style={{ flex: 1 }}>
                  {i.uses}/{i.maxUses ?? '∞'} used · expires {new Date(i.expiresAt).toLocaleDateString()}
                </Text>
                <Button label="Revoke" variant="ghost" onPress={() => revoke(i.id)} />
              </View>
            ))}
          </View>
        ) : null}
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  body: { gap: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
})
