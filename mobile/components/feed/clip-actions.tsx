import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { Share, StyleSheet, View } from 'react-native'
import type { Attempt } from '../../lib/api-v2/endpoints'
import { describeError } from '../../lib/api-v2/errors'
import { api } from '../../lib/auth/runtime'
import { confirm } from '../../lib/confirm'
import { clipShareMessage, clipShareUrl } from '../../lib/dares/share'
import { REPORT_REASONS, safety, type ReportReason } from '../../lib/dares/safety'
import { haptic } from '../../theme/haptics'
import { spacing } from '../../theme/layout'
import { Button } from '../ui/button'
import { Sheet } from '../ui/sheet'
import { useToast } from '../ui/toast'

type Mode = { kind: 'more' | 'report'; attempt: Attempt } | null

type Options = {
  myUserId: string
  /** The clip left the viewer's world (deleted, author blocked). */
  onRemoved?: (attemptId: string) => void
}

/** Share, report, block and delete for a clip; shared by the feed and the detail screen. */
export function useClipActions({ myUserId, onRemoved }: Options) {
  const toast = useToast()
  const [mode, setMode] = useState<Mode>(null)
  const close = useCallback(() => setMode(null), [])

  const fail = useCallback(
    (e: unknown) => {
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    },
    [toast],
  )

  const share = useCallback(async (a: Attempt) => {
    // Native share sheet: the link (/d/[id]) opens the web preview, then the app.
    const url = clipShareUrl(a.id)
    await Share.share({ message: clipShareMessage(a.dare.title, a.id), url }).catch(() => undefined)
  }, [])

  const report = useCallback(
    async (a: Attempt, reason: ReportReason) => {
      close()
      try {
        await safety.reportClip(a.id, reason)
        haptic.select()
        toast.show({ message: 'Reported. Thanks for keeping Wato safe.' })
      } catch (e) {
        fail(e)
      }
    },
    [close, fail, toast],
  )

  const block = useCallback(
    async (a: Attempt) => {
      close()
      const name = a.user.username
      if (!(await confirm({ title: `Block @${name}?`, message: "You won't see each other's clips, and any friendship ends.", confirmLabel: 'Block', destructive: true }))) return
      try {
        await safety.blockUser(a.user.id)
        haptic.warn()
        onRemoved?.(a.id)
        toast.show({ message: `Blocked @${name}` })
      } catch (e) {
        fail(e)
      }
    },
    [close, fail, onRemoved, toast],
  )

  const remove = useCallback(
    async (a: Attempt) => {
      close()
      if (!(await confirm({ title: 'Delete this clip?', message: 'It and its video are removed for everyone.', confirmLabel: 'Delete', destructive: true }))) return
      try {
        await api.attempts.remove(a.id)
        haptic.warn()
        onRemoved?.(a.id)
      } catch (e) {
        fail(e)
      }
    },
    [close, fail, onRemoved],
  )

  const handlers = useMemo(
    () => ({
      onShare: share,
      onMore: (a: Attempt) => setMode({ kind: 'more', attempt: a }),
    }),
    [share],
  )

  const a = mode?.attempt ?? null
  const own = a?.user.id === myUserId
  let sheet: ReactNode = null
  if (mode?.kind === 'more' && a) {
    sheet = (
      <>
        <Button label="Share" variant="secondary" icon="share-outline" fullWidth onPress={() => { close(); void share(a) }} />
        {own ? (
          <Button label="Delete clip" variant="secondary" icon="trash-outline" fullWidth onPress={() => remove(a)} />
        ) : (
          <>
            <Button label="Report clip" variant="secondary" icon="flag-outline" fullWidth onPress={() => setMode({ kind: 'report', attempt: a })} />
            <Button label={`Block @${a.user.username}`} variant="secondary" icon="ban-outline" fullWidth onPress={() => block(a)} />
          </>
        )}
      </>
    )
  } else if (mode?.kind === 'report' && a) {
    sheet = (
      <>
        {REPORT_REASONS.map((r) => (
          <Button key={r.reason} label={r.label} variant="secondary" fullWidth onPress={() => report(a, r.reason)} />
        ))}
      </>
    )
  }

  const title = mode?.kind === 'report' ? 'Report clip' : 'Clip options'
  const sheets = (
    <Sheet visible={!!mode} onClose={close} title={title}>
      <View style={styles.stack}>{sheet}</View>
    </Sheet>
  )

  return { handlers, sheets }
}

const styles = StyleSheet.create({
  stack: { gap: spacing.sm, paddingBottom: spacing.sm },
})
