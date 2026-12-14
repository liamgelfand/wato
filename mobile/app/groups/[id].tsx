import { useState } from 'react'
import { ActionSheetIOS, Alert, Platform, StyleSheet, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { InviteSheet } from '../../components/groups/invite-sheet'
import { Tag } from '../../components/people/tag'
import { UserRow } from '../../components/people/user-row'
import { ScreenShell } from '../../components/screen-shell'
import { ErrorState, RowSkeletons } from '../../components/state-views'
import { Button } from '../../components/ui/button'
import { IconButton } from '../../components/ui/icon-button'
import { Text } from '../../components/ui/text'
import { useToast } from '../../components/ui/toast'
import { usePaged, useResource } from '../../hooks/use-resource'
import { describeError, isApiError } from '../../lib/api-v2/errors'
import type { GroupMember, GroupRole } from '../../lib/api-v2/endpoints'
import { api } from '../../lib/auth/runtime'
import { useCurrentUser } from '../../components/auth/auth-provider'
import { confirm } from '../../lib/confirm'
import { haptic } from '../../theme/haptics'
import { spacing } from '../../theme/layout'

const ROLE_LABEL: Record<GroupRole, string> = { OWNER: 'Owner', ADMIN: 'Admin', MEMBER: 'Member' }

export default function GroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const groupId = String(id)
  const me = useCurrentUser()
  const toast = useToast()
  const group = useResource(() => api.groups.get(groupId), [groupId])
  const g = group.data
  const isMember = !!g?.myRole
  const members = usePaged(
    (cursor) => (isMember ? api.groups.members(groupId, cursor) : Promise.resolve({ items: [], nextCursor: null })),
    [groupId, isMember],
  )
  const [inviting, setInviting] = useState(false)
  const [busy, setBusy] = useState(false)

  const role = g?.myRole ?? null
  const canManage = role === 'OWNER' || role === 'ADMIN'

  async function run(fn: () => Promise<unknown>, after?: () => void) {
    setBusy(true)
    try {
      await fn()
      haptic.post()
      after?.()
    } catch (e) {
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  async function leave() {
    if (!(await confirm({ title: `Leave ${g?.name}?`, confirmLabel: 'Leave', destructive: true }))) return
    if (role === 'OWNER' && (g?.memberCount ?? 1) > 1) {
      toast.show({ message: 'Make someone else the owner before you leave.', tone: 'error' })
      return
    }
    await run(() => api.groups.leave(groupId), () => router.replace('/(tabs)/friends' as never))
  }

  async function deleteGroup() {
    if (!(await confirm({ title: `Delete ${g?.name}?`, message: 'This removes the group for everyone.', confirmLabel: 'Delete', destructive: true }))) return
    await run(() => api.groups.remove(groupId), () => router.replace('/(tabs)/friends' as never))
  }

  async function removeMember(m: GroupMember) {
    const name = m.user.displayName || m.user.username
    if (!(await confirm({ title: `Remove ${name}?`, confirmLabel: 'Remove', destructive: true }))) return
    const before = members.items
    members.setItems((prev) => prev.filter((x) => x.user.id !== m.user.id))
    try {
      await api.groups.removeMember(groupId, m.user.id)
      void group.reload()
    } catch (e) {
      members.setItems(() => before)
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    }
  }

  async function setRole(m: GroupMember, next: GroupRole) {
    const before = members.items
    members.setItems((prev) => prev.map((x) => (x.user.id === m.user.id ? { ...x, role: next } : x)))
    try {
      await api.groups.setRole(groupId, m.user.id, next)
      haptic.select()
      if (next === 'OWNER') void group.reload()
    } catch (e) {
      members.setItems(() => before)
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    }
  }

  /** Native menu for a member: owner can change roles; admins and owners can remove (server enforces the matrix). */
  function memberMenu(m: GroupMember) {
    const options: { label: string; run: () => void; destructive?: boolean }[] = []
    if (role === 'OWNER') {
      if (m.role === 'MEMBER') options.push({ label: 'Make admin', run: () => setRole(m, 'ADMIN') })
      if (m.role === 'ADMIN') options.push({ label: 'Make member', run: () => setRole(m, 'MEMBER') })
      options.push({
        label: 'Make owner',
        run: async () => {
          if (await confirm({ title: 'Transfer ownership?', message: 'You will become an admin.', confirmLabel: 'Transfer' })) void setRole(m, 'OWNER')
        },
      })
    }
    if (role === 'OWNER' || (role === 'ADMIN' && m.role === 'MEMBER')) {
      options.push({ label: 'Remove from group', destructive: true, run: () => removeMember(m) })
    }
    if (!options.length) return
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: [...options.map((o) => o.label), 'Cancel'],
          cancelButtonIndex: options.length,
          destructiveButtonIndex: options.findIndex((o) => o.destructive),
        },
        (i) => options[i]?.run(),
      )
    } else {
      Alert.alert('Member', undefined, [
        ...options.map((o) => ({ text: o.label, style: o.destructive ? ('destructive' as const) : ('default' as const), onPress: o.run })),
        { text: 'Cancel', style: 'cancel' as const },
      ])
    }
  }

  if (group.loading && !g) {
    return (
      <ScreenShell back>
        <RowSkeletons count={4} />
      </ScreenShell>
    )
  }
  if (!g) {
    const gone = isApiError(group.error) && group.error.status === 404
    return (
      <ScreenShell back>
        {gone ? <Text variant="heading">This group isn't available.</Text> : <ErrorState error={group.error} onRetry={group.reload} />}
      </ScreenShell>
    )
  }

  return (
    <ScreenShell
      back
      title={g.name}
      subtitle={g.description ?? undefined}
      onRefresh={() => {
        void group.reload()
        void members.reload()
      }}
      refreshing={false}
      right={canManage ? <IconButton icon="person-add-outline" label="Invite people" variant="filled" onPress={() => setInviting(true)} /> : undefined}
    >
      <View style={styles.tags}>
        <Tag label={g.privacy === 'PUBLIC' ? 'Public' : 'Private'} />
        <Tag label={g.campus.name} />
        {role ? <Tag label={ROLE_LABEL[role]} accent /> : null}
      </View>
      <Text variant="caption" tone="textMuted">
        {g.memberCount} {g.memberCount === 1 ? 'member' : 'members'}
      </Text>

      {!isMember && g.privacy === 'PUBLIC' ? (
        <Button
          label="Join group"
          size="lg"
          fullWidth
          loading={busy}
          onPress={() => run(() => api.groups.joinPublic(groupId), () => void group.reload())}
        />
      ) : null}

      {isMember ? (
        <View style={styles.list}>
          <Text variant="overline" tone="textMuted">
            Members
          </Text>
          {members.loading ? (
            <RowSkeletons count={3} />
          ) : members.error && !members.items.length ? (
            <ErrorState error={members.error} onRetry={members.reload} />
          ) : (
            members.items.map((m) => (
              <UserRow
                key={m.user.id}
                user={m.user}
                subtitle={m.user.id === me.id ? 'You' : ROLE_LABEL[m.role]}
                actions={
                  m.user.id !== me.id && canManage && m.role !== 'OWNER' ? (
                    <IconButton icon="ellipsis-horizontal" label={`Manage ${m.user.username}`} onPress={() => memberMenu(m)} />
                  ) : undefined
                }
              />
            ))
          )}
          {members.hasMore ? <Button label="Load more" variant="ghost" loading={members.loadingMore} onPress={members.loadMore} /> : null}
          <Button label="Leave group" variant="secondary" disabled={busy} onPress={leave} />
          {role === 'OWNER' ? <Button label="Delete group" variant="destructive" disabled={busy} onPress={deleteGroup} /> : null}
        </View>
      ) : null}

      <InviteSheet visible={inviting} onClose={() => setInviting(false)} groupId={groupId} groupName={g.name} />
    </ScreenShell>
  )
}

const styles = StyleSheet.create({
  tags: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  list: { gap: spacing.md },
})
