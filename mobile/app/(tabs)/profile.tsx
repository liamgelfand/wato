import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import { useCurrentUser } from '../../components/auth/auth-provider'
import { Tag } from '../../components/people/tag'
import { ScreenShell } from '../../components/screen-shell'
import { Avatar } from '../../components/ui/avatar'
import { Card } from '../../components/ui/card'
import { Divider } from '../../components/ui/divider'
import { Icon, type IconName } from '../../components/ui/icon'
import { IconButton } from '../../components/ui/icon-button'
import { Pressable } from '../../components/ui/pressable'
import { Text } from '../../components/ui/text'
import { useToast } from '../../components/ui/toast'
import { describeError } from '../../lib/api-v2/errors'
import { auth } from '../../lib/auth/runtime'
import { confirm } from '../../lib/confirm'
import { useTheme } from '../../theme/use-theme'
import { haptic } from '../../theme/haptics'
import { TAB_BAR_CLEARANCE } from '../../lib/tab-bar-metrics'
import { radii, spacing } from '../../theme/layout'

function Row({ icon, label, detail, onPress }: { icon: IconName; label: string; detail?: string; onPress: () => void }) {
  const { colors } = useTheme()
  return (
    <Pressable accessibilityLabel={label} scaleTo={1} onPress={onPress} style={styles.row}>
      <Icon name={icon} size={22} color={colors.textMuted} />
      <Text style={styles.rowLabel}>{label}</Text>
      {detail ? (
        <Text variant="caption" tone="textMuted">
          {detail}
        </Text>
      ) : null}
      <Icon name="chevron-forward" size={18} color={colors.textFaint} />
    </Pressable>
  )
}

export default function ProfileTab() {
  const user = useCurrentUser()
  const toast = useToast()
  const [refreshing, setRefreshing] = useState(false)
  const name = user.displayName || user.username

  async function refresh() {
    setRefreshing(true)
    try {
      await auth.refreshProfile()
    } catch (e) {
      toast.show({ message: describeError(e), tone: 'error' })
    } finally {
      setRefreshing(false)
    }
  }

  async function logOut() {
    if (!(await confirm({ title: 'Log out of Wato?', confirmLabel: 'Log out', destructive: true }))) return
    haptic.warn()
    await auth.signOut()
  }

  return (
    <ScreenShell
      title="You"
      refreshing={refreshing}
      onRefresh={refresh}
      right={<IconButton icon="create-outline" label="Edit profile" variant="filled" onPress={() => router.push('/profile/edit')} />}
    >
      <View style={styles.head}>
        <Avatar name={name} uri={user.avatarUrl} size={88} />
        <View style={styles.names}>
          <Text variant="heading">{name}</Text>
          <Text tone="textMuted">@{user.username}</Text>
        </View>
        <View style={styles.tags}>
          {user.campus ? <Tag label={user.campus.name} accent /> : null}
          {user.eduVerified ? <Tag label="Campus verified" /> : null}
          {user.isPrivate ? <Tag label="Private" /> : null}
        </View>
        {user.bio ? <Text>{user.bio}</Text> : null}
      </View>

      <Card radius={radii.md} style={styles.group}>
        <Row icon="people-outline" label="Friends" onPress={() => router.push('/people')} />
        <Divider inset={spacing.md + 22 + spacing.md} />
        <Row icon="ban-outline" label="Blocked users" onPress={() => router.push('/people/blocked')} />
        {!user.eduVerified ? (
          <>
            <Divider inset={spacing.md + 22 + spacing.md} />
            <Row icon="school-outline" label="Verify your campus" detail=".edu email" onPress={() => router.push('/edu-verify')} />
          </>
        ) : null}
        <Divider inset={spacing.md + 22 + spacing.md} />
        <Row icon="settings-outline" label="Settings" onPress={() => router.push('/profile/settings')} />
      </Card>
      <Card radius={radii.md} style={styles.group}>
        <Row icon="log-out-outline" label="Log out" onPress={logOut} />
      </Card>
      <View style={{ height: TAB_BAR_CLEARANCE }} />
    </ScreenShell>
  )
}

const styles = StyleSheet.create({
  head: { gap: spacing.md, alignItems: 'flex-start' },
  names: { gap: 2 },
  tags: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, paddingHorizontal: spacing.md },
  group: { marginTop: spacing.md },
  rowLabel: { flex: 1 },
})
