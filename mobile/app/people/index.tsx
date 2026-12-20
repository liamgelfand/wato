import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import { ScreenShell } from '../../components/screen-shell'
import { UserRow } from '../../components/people/user-row'
import { ErrorState, RowSkeletons } from '../../components/state-views'
import { Button } from '../../components/ui/button'
import { Chip } from '../../components/ui/chip'
import { EmptyState } from '../../components/ui/empty-state'
import { IconButton } from '../../components/ui/icon-button'
import { SwipeRow } from '../../components/ui/swipe-row'
import { Text } from '../../components/ui/text'
import { TextField } from '../../components/ui/text-field'
import { useToast } from '../../components/ui/toast'
import { usePaged, useReloadOnFocus, useResource } from '../../hooks/use-resource'
import { describeError, isApiError } from '../../lib/api-v2/errors'
import type { PublicUser } from '../../lib/api-v2/endpoints'
import { api } from '../../lib/auth/runtime'
import { confirm } from '../../lib/confirm'
import { haptic } from '../../theme/haptics'
import { radii, spacing } from '../../theme/layout'

type Tab = 'friends' | 'requests' | 'find'

export default function PeopleScreen() {
  const [tab, setTab] = useState<Tab>('friends')
  return (
    <ScreenShell
      back
      title="Friends"
      right={<IconButton icon="ban-outline" label="Blocked users" onPress={() => router.push('/people/blocked')} />}
    >
      <View style={styles.chips}>
        <Chip label="Friends" selected={tab === 'friends'} onPress={() => setTab('friends')} />
        <Chip label="Requests" selected={tab === 'requests'} onPress={() => setTab('requests')} />
        <Chip label="Find" selected={tab === 'find'} onPress={() => setTab('find')} />
      </View>
      {tab === 'friends' ? <FriendsList onFind={() => setTab('find')} /> : null}
      {tab === 'requests' ? <Requests /> : null}
      {tab === 'find' ? <Find /> : null}
    </ScreenShell>
  )
}

function FriendsList({ onFind }: { onFind: () => void }) {
  const toast = useToast()
  const list = usePaged((cursor) => api.friends.list(cursor), [])
  useReloadOnFocus(list.reload)

  async function remove(friendshipId: string, name: string) {
    if (!(await confirm({ title: `Remove ${name}?`, message: "You'll need to send a new request to be friends again.", confirmLabel: 'Remove', destructive: true }))) return
    const before = list.items
    list.setItems((prev) => prev.filter((f) => f.friendshipId !== friendshipId))
    try {
      await api.friends.remove(friendshipId)
    } catch (e) {
      list.setItems(() => before)
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    }
  }

  if (list.loading) return <RowSkeletons />
  if (list.error && list.items.length === 0) return <ErrorState error={list.error} onRetry={list.reload} />
  if (list.items.length === 0) {
    return <EmptyState icon="people-outline" title="No friends yet" body="Find people by username and send a request." actionLabel="Find people" onAction={onFind} />
  }
  return (
    <View style={styles.list}>
      {list.items.map((f) => (
        <UserRow
          key={f.friendshipId}
          user={f.user}
          actions={<IconButton icon="person-remove-outline" label={`Remove ${f.user.username}`} onPress={() => remove(f.friendshipId, f.user.displayName || f.user.username)} />}
        />
      ))}
      {list.hasMore ? <Button label="Load more" variant="ghost" loading={list.loadingMore} onPress={list.loadMore} /> : null}
    </View>
  )
}

function Requests() {
  const toast = useToast()
  const incoming = usePaged((c) => api.friends.requests('incoming', c), [])
  const outgoing = usePaged((c) => api.friends.requests('outgoing', c), [])
  useReloadOnFocus(async () => {
    await Promise.all([incoming.reload(), outgoing.reload()])
  })

  /** Optimistic: drop the row now, put it back (and say why) if the server refuses. */
  async function act(
    list: typeof incoming,
    id: string,
    call: () => Promise<unknown>,
    ok: string,
  ) {
    const before = list.items
    list.setItems((prev) => prev.filter((r) => r.id !== id))
    try {
      await call()
      haptic.post()
      toast.show({ message: ok, tone: 'success' })
    } catch (e) {
      list.setItems(() => before)
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    }
  }

  if (incoming.loading || outgoing.loading) return <RowSkeletons count={4} />
  const error = incoming.error ?? outgoing.error
  if (error && incoming.items.length + outgoing.items.length === 0) {
    return <ErrorState error={error} onRetry={() => Promise.all([incoming.reload(), outgoing.reload()]).then(() => undefined)} />
  }
  if (incoming.items.length + outgoing.items.length === 0) {
    return <EmptyState icon="mail-open-outline" title="No pending requests" body="New requests show up here." />
  }
  return (
    <View style={styles.list}>
      {incoming.items.length ? <Text variant="overline" tone="textMuted">Received</Text> : null}
      {incoming.items.map((r) => {
        const accept = () => act(incoming, r.id, () => api.friends.accept(r.id), `You and ${r.user.username} are friends`)
        const decline = () => act(incoming, r.id, () => api.friends.decline(r.id), 'Request declined')
        return (
          <SwipeRow
            key={r.id}
            radius={radii.md}
            start={{ label: 'Accept', icon: 'checkmark-circle-outline', onCommit: accept }}
            end={{ label: 'Decline', icon: 'close-circle-outline', onCommit: decline }}
          >
            <UserRow
              user={r.user}
              actions={
                <>
                  <Button label="Accept" onPress={accept} />
                  <IconButton icon="close" label={`Decline ${r.user.username}`} variant="filled" onPress={decline} />
                </>
              }
            />
          </SwipeRow>
        )
      })}
      {outgoing.items.length ? <Text variant="overline" tone="textMuted">Sent</Text> : null}
      {outgoing.items.map((r) => {
        const cancel = () => act(outgoing, r.id, () => api.friends.cancel(r.id), 'Request cancelled')
        return (
          <SwipeRow key={r.id} radius={radii.md} end={{ label: 'Cancel', icon: 'close-circle-outline', onCommit: cancel }}>
            <UserRow user={r.user} actions={<Button label="Cancel" variant="secondary" onPress={cancel} />} />
          </SwipeRow>
        )
      })}
    </View>
  )
}

function Find() {
  const toast = useToast()
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [sent, setSent] = useState<Set<string>>(new Set())

  // Debounce typing; the API wants 2 to 30 characters.
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 300)
    return () => clearTimeout(t)
  }, [q])

  const results = useResource(
    () => (term.length >= 2 ? api.friends.search(term).then((r) => r.items) : Promise.resolve([] as PublicUser[])),
    [term],
  )

  async function add(user: PublicUser) {
    setSent((s) => new Set(s).add(user.id))
    try {
      await api.friends.sendRequest(user.username)
      haptic.post()
    } catch (e) {
      setSent((s) => {
        const n = new Set(s)
        n.delete(user.id)
        return n
      })
      haptic.error()
      toast.show({ message: isApiError(e) && e.status === 429 ? describeError(e) : describeError(e, "Couldn't send the request."), tone: 'error' })
    }
  }

  return (
    <View style={styles.list}>
      <TextField label="Username" icon="search" value={q} onChangeText={setQ} autoCapitalize="none" autoCorrect={false} maxLength={30} helper="At least 2 characters" />
      {term.length < 2 ? null : results.loading ? (
        <RowSkeletons count={3} />
      ) : results.error ? (
        <ErrorState error={results.error} onRetry={results.reload} />
      ) : results.data?.length ? (
        results.data.map((u) => (
          <UserRow
            key={u.id}
            user={u}
            actions={
              sent.has(u.id) ? (
                <Button label="Sent" variant="secondary" disabled />
              ) : (
                <Button label="Add" onPress={() => add(u)} />
              )
            }
          />
        ))
      ) : (
        <EmptyState icon="search-outline" title="No one found" body={`Nobody matches "${term}".`} />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', gap: spacing.sm },
  list: { gap: spacing.md },
})
