import { useState } from 'react'
import { Image, StyleSheet, View, useWindowDimensions } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { ScreenShell } from '../../components/screen-shell'
import { ErrorState } from '../../components/state-views'
import { Avatar } from '../../components/ui/avatar'
import { Tag } from '../../components/people/tag'
import { Button } from '../../components/ui/button'
import { Sheet } from '../../components/ui/sheet'
import { Pressable } from '../../components/ui/pressable'
import { Skeleton } from '../../components/ui/skeleton'
import { Text } from '../../components/ui/text'
import { useToast } from '../../components/ui/toast'
import { usePaged, useResource } from '../../hooks/use-resource'
import { describeError, isApiError } from '../../lib/api-v2/errors'
import { api } from '../../lib/auth/runtime'
import { confirm } from '../../lib/confirm'
import { REPORT_REASONS, safety, type ReportReason } from '../../lib/dares/safety'
import { haptic } from '../../theme/haptics'
import { radii, spacing } from '../../theme/layout'
import { useTheme } from '../../theme/use-theme'

export default function UserProfileScreen() {
  const { username } = useLocalSearchParams<{ username: string }>()
  const toast = useToast()
  const profile = useResource(() => api.users.byUsername(String(username)), [username])
  const [busy, setBusy] = useState(false)
  const [reporting, setReporting] = useState(false)
  const { colors } = useTheme()
  const { width } = useWindowDimensions()
  const clips = usePaged((cursor) => api.users.clips(String(username), cursor), [username])
  const p = profile.data
  const tile = Math.floor((width - spacing.lg * 2 - GRID_GAP * 2) / 3)

  async function toggleFollow() {
    if (!p) return
    const next = !p.isFollowing
    setBusy(true)
    try {
      const res = next ? await api.users.follow(p.username) : await api.users.unfollow(p.username)
      haptic.select()
      profile.setData((prev) => prev && { ...prev, isFollowing: res.isFollowing, counts: { ...prev.counts, followers: res.followers } })
    } catch (e) {
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  async function message() {
    if (!p) return
    setBusy(true)
    try {
      const thread = await api.dm.open(p.id)
      router.push(`/messages/${thread.id}` as never)
    } catch (e) {
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const openList = (kind: 'followers' | 'following') => router.push(`/user/follows/${encodeURIComponent(String(username))}?kind=${kind}` as never)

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

  async function report(reason: ReportReason) {
    if (!p) return
    setReporting(false)
    try {
      await safety.reportUser(p.id, reason)
      haptic.select()
      toast.show({ message: 'Reported. Thanks for keeping Wato safe.' })
    } catch (e) {
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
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
    <ScreenShell
      back
      right={p.isSelf ? <Button label="Edit" icon="create-outline" variant="secondary" onPress={() => router.push('/profile/edit')} /> : undefined}
    >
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
      <View style={styles.stats}>
        <Stat label="Posts" value={p.counts.posts} />
        <Stat label="Followers" value={p.counts.followers} onPress={() => openList('followers')} />
        <Stat label="Following" value={p.counts.following} onPress={() => openList('following')} />
        {p.streak != null ? <Stat label="Streak" value={p.streak} /> : null}
      </View>
      {!p.isSelf ? (
        <View style={styles.actions}>
          <Button
            label={p.isFollowing ? 'Following' : p.followsYou ? 'Follow back' : 'Follow'}
            icon={p.isFollowing ? 'checkmark' : 'person-add-outline'}
            variant={p.isFollowing ? 'secondary' : 'primary'}
            loading={busy}
            onPress={toggleFollow}
            style={styles.flex}
          />
          <Button label="Message" icon="chatbubble-outline" variant="secondary" disabled={busy} onPress={message} style={styles.flex} />
        </View>
      ) : null}
      {p.friendship === 'NONE' ? <Button label="Add friend" icon="person-add-outline" size="lg" fullWidth loading={busy} onPress={addFriend} /> : null}
      {p.friendship === 'REQUEST_SENT' ? <Button label="Request sent" variant="secondary" size="lg" fullWidth disabled /> : null}
      {p.friendship === 'REQUEST_RECEIVED' ? <Button label="Review their request" size="lg" fullWidth onPress={() => router.push('/people')} /> : null}
      {p.friendship === 'FRIENDS' ? <Button label="Friends" icon="checkmark" variant="secondary" size="lg" fullWidth disabled /> : null}
      {clips.items.length > 0 ? (
        <View style={styles.grid}>
          {clips.items.map((a) => {
            const thumb = a.clip.playback?.posterUrl ?? a.clip.playback?.thumbnailUrl
            return (
              <Pressable
                key={a.id}
                accessibilityRole="button"
                accessibilityLabel={`Watch clip: ${a.dare.title}`}
                onPress={() => router.push({ pathname: '/clip/[id]', params: { id: a.id } })}
                style={{ width: tile, height: Math.round(tile * 1.4), borderRadius: radii.sm, backgroundColor: colors.borderSubtle, overflow: 'hidden' }}
              >
                {thumb ? <Image source={{ uri: thumb }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
              </Pressable>
            )
          })}
        </View>
      ) : clips.loading ? null : (
        <Text tone="textMuted">{p.isPrivate && !p.isSelf && p.friendship !== 'FRIENDS' ? 'This account is private.' : 'No clips yet.'}</Text>
      )}
      {clips.hasMore ? <Button label="Load more" variant="secondary" loading={clips.loadingMore} onPress={() => void clips.loadMore()} /> : null}
      {!p.isSelf ? (
        <>
          <Button label="Report" variant="ghost" fullWidth disabled={busy} onPress={() => setReporting(true)} />
          <Button label="Block" variant="ghost" fullWidth disabled={busy} onPress={block} />
        </>
      ) : null}
      <Sheet visible={reporting} onClose={() => setReporting(false)} title={`Report @${p.username}`}>
        <View style={styles.reasons}>
          {REPORT_REASONS.map((r) => (
            <Button key={r.reason} label={r.label} variant="secondary" fullWidth onPress={() => report(r.reason)} />
          ))}
        </View>
      </Sheet>
    </ScreenShell>
  )
}

const GRID_GAP = 4

function Stat({ label, value, onPress }: { label: string; value: number; onPress?: () => void }) {
  const body = (
    <View style={styles.stat}>
      <Text variant="heading">{String(value)}</Text>
      <Text variant="caption" tone="textMuted">
        {label}
      </Text>
    </View>
  )
  if (!onPress) return body
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${value} ${label}`} onPress={onPress}>
      {body}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  stats: { flexDirection: 'row', justifyContent: 'space-around' },
  stat: { alignItems: 'center', gap: 2, minWidth: 64 },
  actions: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GRID_GAP },
  head: { gap: spacing.md, alignItems: 'flex-start' },
  names: { gap: 2 },
  reasons: { gap: spacing.sm },
  badges: { flexDirection: 'row', gap: spacing.sm },
})
