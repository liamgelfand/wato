import { useEffect, useState } from 'react'
import { FlatList, StyleSheet, TextInput, View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { MESSAGE_MAX_LENGTH } from '@wato/contracts'
import { useCurrentUser } from '../../components/auth/auth-provider'
import { ScreenShell } from '../../components/screen-shell'
import { ErrorState } from '../../components/state-views'
import { Button } from '../../components/ui/button'
import { Sheet } from '../../components/ui/sheet'
import { Text } from '../../components/ui/text'
import { useToast } from '../../components/ui/toast'
import { useRealtime } from '../../hooks/use-realtime'
import { usePaged, useResource } from '../../hooks/use-resource'
import type { DmMessage } from '../../lib/api-v2/endpoints'
import { describeError } from '../../lib/api-v2/errors'
import { api } from '../../lib/auth/runtime'
import { REPORT_REASONS, type ReportReason } from '../../lib/dares/safety'
import { haptic } from '../../theme/haptics'
import { MIN_TOUCH, radii, spacing } from '../../theme/layout'
import { fontFamily } from '../../theme/typography'
import { useTheme } from '../../theme/use-theme'

export default function ThreadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const threadId = String(id)
  const { colors } = useTheme()
  const me = useCurrentUser()
  const toast = useToast()
  const thread = useResource(() => api.dm.thread(threadId), [threadId])
  const messages = usePaged((c) => api.dm.messages(threadId, c), [threadId])
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [reporting, setReporting] = useState<DmMessage | null>(null)
  const { setItems } = messages

  useEffect(() => {
    void api.dm.markRead(threadId).catch(() => undefined)
  }, [threadId])

  const add = (m: DmMessage) => setItems((prev) => (prev.some((x) => x.id === m.id) ? prev : [m, ...prev]))

  useRealtime((e) => {
    if (e.type !== 'dm.message' || e.message.threadId !== threadId) return
    add(e.message)
    if (e.message.senderId !== me.id) void api.dm.markRead(threadId).catch(() => undefined)
  })

  const send = async () => {
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    try {
      const sent = await api.dm.send(threadId, body)
      setText('')
      haptic.select()
      add(sent)
    } catch (e) {
      haptic.error()
      toast.show({ message: describeError(e), tone: 'error' })
    } finally {
      setSending(false)
    }
  }

  const report = async (reason: ReportReason) => {
    const target = reporting
    setReporting(null)
    if (!target) return
    try {
      await api.reports.create('MESSAGE', target.id, reason === 'UNSAFE' ? 'DANGEROUS' : reason)
      toast.show({ message: 'Reported. Thanks for keeping Wato safe.' })
    } catch (e) {
      toast.show({ message: describeError(e), tone: 'error' })
    }
  }

  const other = thread.data?.other
  return (
    <ScreenShell back fixed title={other ? other.displayName || other.username : 'Message'}>
      {thread.error ? (
        <ErrorState error={thread.error} onRetry={thread.reload} />
      ) : (
        <View style={styles.flex}>
          <FlatList
            data={messages.items}
            keyExtractor={(m) => m.id}
            inverted
            onEndReached={messages.loadMore}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => {
              const mine = item.senderId === me.id
              return (
                <View style={[styles.line, mine ? styles.mine : styles.theirs]}>
                  <Text
                    accessibilityHint={mine ? undefined : 'Long press to report'}
                    onLongPress={mine ? undefined : () => setReporting(item)}
                    style={[styles.bubble, { backgroundColor: mine ? colors.accent : colors.surfaceRaised }]}
                  >
                    {item.body}
                  </Text>
                </View>
              )
            }}
          />
          <View style={styles.composer}>
            <TextInput
              accessibilityLabel="Message"
              value={text}
              onChangeText={setText}
              maxLength={MESSAGE_MAX_LENGTH}
              placeholder="Message"
              placeholderTextColor={colors.textFaint}
              selectionColor={colors.accent}
              multiline
              style={[styles.input, { backgroundColor: colors.surfaceRaised, borderColor: colors.borderStrong, color: colors.text, fontFamily: fontFamily.regular }]}
            />
            <Button label="Send" onPress={send} loading={sending} disabled={!text.trim()} />
          </View>
        </View>
      )}
      <Sheet visible={!!reporting} onClose={() => setReporting(null)} title="Report message">
        <View style={styles.stack}>
          {REPORT_REASONS.map((r) => (
            <Button key={r.reason} label={r.label} variant="secondary" fullWidth onPress={() => report(r.reason)} />
          ))}
        </View>
      </Sheet>
    </ScreenShell>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  line: { flexDirection: 'row', paddingVertical: 2 },
  mine: { justifyContent: 'flex-end' },
  theirs: { justifyContent: 'flex-start' },
  bubble: { maxWidth: '80%', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radii.md, overflow: 'hidden' },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, paddingTop: spacing.sm },
  input: { flex: 1, minHeight: MIN_TOUCH, maxHeight: 120, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16 },
  stack: { gap: spacing.sm, paddingBottom: spacing.sm },
})
