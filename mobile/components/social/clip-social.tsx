import { useCallback, useEffect, useState } from 'react'
import { FlatList, StyleSheet, TextInput, View } from 'react-native'
import { COMMENT_MAX_LENGTH } from '@wato/contracts'
import { useResource } from '../../hooks/use-resource'
import { useRealtime } from '../../hooks/use-realtime'
import type { Comment, ReactionSummary } from '../../lib/api-v2/endpoints'
import { describeError } from '../../lib/api-v2/errors'
import { api } from '../../lib/auth/runtime'
import { REPORT_REASONS, type ReportReason } from '../../lib/dares/safety'
import { haptic } from '../../theme/haptics'
import { MIN_TOUCH, radii, spacing } from '../../theme/layout'
import { fontFamily } from '../../theme/typography'
import { useTheme } from '../../theme/use-theme'
import { Avatar } from '../ui/avatar'
import { UserLink } from '../people/user-link'
import { Button } from '../ui/button'
import { IconButton } from '../ui/icon-button'
import { applyReaction, ReactionBar, type ReactionKind, type ReactionState } from '../ui/reaction-bar'
import { Sheet } from '../ui/sheet'
import { Text } from '../ui/text'
import { useToast } from '../ui/toast'

const TO_API = { fire: 'FIRE', dead: 'DEAD', wow: 'WOW', w: 'W' } as const
const FROM_API: Record<string, ReactionKind> = { FIRE: 'fire', DEAD: 'dead', WOW: 'wow', W: 'w' }

const toState = (s: ReactionSummary): ReactionState => ({
  counts: { fire: s.counts.FIRE, dead: s.counts.DEAD, wow: s.counts.WOW, w: s.counts.W },
  mine: s.mine ? (FROM_API[s.mine] ?? null) : null,
})

/** Lets a like made elsewhere (double-tap) refresh any mounted ClipReactions for that clip. */
const likeListeners = new Set<(attemptId: string) => void>()

/** Reaction picker for a clip. Optimistic, rolls back on error, and refreshes when someone else reacts live. */
export function ClipReactions({ attemptId }: { attemptId: string }) {
  const toast = useToast()
  const summary = useResource(async () => toState(await api.reactions.get(attemptId)), [attemptId])
  const { reload } = summary

  useEffect(() => {
    const onLike = (id: string) => {
      if (id === attemptId) void reload()
    }
    likeListeners.add(onLike)
    return () => {
      likeListeners.delete(onLike)
    }
  }, [attemptId, reload])

  useRealtime((e) => {
    if (e.type === 'reaction' && e.attemptId === attemptId) void reload()
  }, attemptId)

  const state = summary.data
  if (!state) return null
  const onReact = async (kind: ReactionKind) => {
    const before = state
    const next = applyReaction(state, kind)
    summary.setData(() => next)
    try {
      const res = next.mine ? await api.reactions.set(attemptId, TO_API[kind]) : await api.reactions.clear(attemptId)
      summary.setData(() => toState(res))
    } catch (e) {
      summary.setData(() => before)
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    }
  }
  return <ReactionBar state={state} onReact={onReact} orientation="horizontal" tone="surface" />
}

/** Double-tap like: sets the fire reaction only when the viewer has no reaction yet, so an existing one is never replaced or cleared. */
export function useLikeClip(attemptId: string) {
  const toast = useToast()
  return useCallback(async () => {
    try {
      const current = await api.reactions.get(attemptId)
      if (current.mine) return
      await api.reactions.set(attemptId, TO_API.fire)
      likeListeners.forEach((l) => l(attemptId))
    } catch (e) {
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    }
  }, [attemptId, toast])
}

/** Comment count for a clip (first page, kept current by realtime), for badges outside the comment list. */
export function useCommentCount(attemptId: string, enabled = true) {
  const list = useResource(async () => (enabled ? (await api.comments.list(attemptId)).items.length : 0), [attemptId, enabled])
  const { setData } = list
  useRealtime((e) => {
    if (!enabled) return
    if (e.type === 'comment.created' && e.comment.attemptId === attemptId) setData((n) => (n ?? 0) + 1)
    else if (e.type === 'comment.removed' && e.attemptId === attemptId) setData((n) => Math.max(0, (n ?? 0) - 1))
  }, attemptId)
  return list.data ?? 0
}

/** Live comments on a clip: new ones arrive over the realtime socket while this is mounted. */
export function ClipComments({ attemptId, myUserId, isClipOwner }: { attemptId: string; myUserId: string; isClipOwner: boolean }) {
  const { colors } = useTheme()
  const toast = useToast()
  const list = useResource(() => api.comments.list(attemptId), [attemptId])
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [reporting, setReporting] = useState<Comment | null>(null)
  const { setData } = list

  const add = useCallback(
    (comment: Comment) =>
      setData((prev) => (!prev || prev.items.some((c) => c.id === comment.id) ? prev : { ...prev, items: [comment, ...prev.items] })),
    [setData],
  )

  useRealtime((e) => {
    if (e.type === 'comment.created' && e.comment.attemptId === attemptId) add(e.comment)
    else if (e.type === 'comment.removed' && e.attemptId === attemptId) {
      setData((prev) => prev && { ...prev, items: prev.items.filter((c) => c.id !== e.commentId) })
    }
  }, attemptId)

  const send = async () => {
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    try {
      const created = await api.comments.create(attemptId, body)
      setText('')
      haptic.select()
      add(created) // the realtime echo may already have added it
    } catch (e) {
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    } finally {
      setSending(false)
    }
  }

  const remove = async (c: Comment) => {
    try {
      await api.comments.remove(c.id)
      setData((prev) => prev && { ...prev, items: prev.items.filter((x) => x.id !== c.id) })
    } catch (e) {
      toast.show({ message: describeError(e), tone: 'error' })
    }
  }

  const report = async (reason: ReportReason) => {
    const target = reporting
    setReporting(null)
    if (!target) return
    try {
      // The clip report list says UNSAFE where the API says DANGEROUS.
      await api.reports.create('COMMENT', target.id, reason === 'UNSAFE' ? 'DANGEROUS' : reason)
      toast.show({ message: 'Reported. Thanks for keeping Wato safe.' })
    } catch (e) {
      toast.show({ message: describeError(e), tone: 'error' })
    }
  }

  const items = list.data?.items ?? []
  return (
    <View style={styles.flex}>
      <FlatList
        data={items}
        keyExtractor={(c) => c.id}
        inverted
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <Text tone="textMuted" style={styles.empty}>
            {list.error ? describeError(list.error) : list.loading ? 'Loading...' : 'No comments yet. Say something.'}
          </Text>
        }
        renderItem={({ item }) => (
          <View style={styles.row}>
            <UserLink user={item.author}>
              <Avatar name={item.author.displayName || item.author.username} uri={item.author.avatarUrl} size={32} />
            </UserLink>
            <View style={styles.flex}>
              <UserLink user={item.author}>
                <Text variant="label" tone="textMuted">
                  @{item.author.username}
                </Text>
              </UserLink>
              <Text>{item.body}</Text>
            </View>
            {item.author.id === myUserId || isClipOwner ? (
              <IconButton icon="trash-outline" label="Delete comment" onPress={() => remove(item)} />
            ) : (
              <IconButton icon="flag-outline" label="Report comment" onPress={() => setReporting(item)} />
            )}
          </View>
        )}
      />
      <View style={styles.composer}>
        <TextInput
          accessibilityLabel="Add a comment"
          value={text}
          onChangeText={setText}
          maxLength={COMMENT_MAX_LENGTH}
          placeholder="Add a comment"
          placeholderTextColor={colors.textFaint}
          selectionColor={colors.accent}
          returnKeyType="send"
          onSubmitEditing={send}
          style={[styles.input, { backgroundColor: colors.surfaceRaised, borderColor: colors.borderInput, color: colors.text, fontFamily: fontFamily.regular }]}
        />
        <Button label="Send" onPress={send} loading={sending} disabled={!text.trim()} />
      </View>
      <Sheet visible={!!reporting} onClose={() => setReporting(null)} title="Report comment">
        <View style={styles.stack}>
          {REPORT_REASONS.map((r) => (
            <Button key={r.reason} label={r.label} variant="secondary" fullWidth onPress={() => report(r.reason)} />
          ))}
        </View>
      </Sheet>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, paddingVertical: spacing.sm },
  empty: { textAlign: 'center', paddingVertical: spacing.lg },
  composer: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingTop: spacing.sm },
  input: { flex: 1, minHeight: MIN_TOUCH, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16 },
  stack: { gap: spacing.sm, paddingBottom: spacing.sm },
})
