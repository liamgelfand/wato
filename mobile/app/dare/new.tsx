import { useMemo, useState, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { ScreenShell } from '../../components/screen-shell'
import { ErrorState } from '../../components/state-views'
import { Button } from '../../components/ui/button'
import { Chip } from '../../components/ui/chip'
import { EmptyState } from '../../components/ui/empty-state'
import { Skeleton } from '../../components/ui/skeleton'
import { Text } from '../../components/ui/text'
import { TextField } from '../../components/ui/text-field'
import { useToast } from '../../components/ui/toast'
import { useResource } from '../../hooks/use-resource'
import { describeError, fieldErrors } from '../../lib/api-v2/errors'
import type { CreateDareRequest, DareCategory } from '../../lib/api-v2/endpoints'
import { api } from '../../lib/auth/runtime'
import { policyHints, validateCustomDare } from '../../lib/dares/policy-hints'
import { haptic } from '../../theme/haptics'
import { spacing } from '../../theme/layout'

const CATEGORIES: DareCategory[] = ['FUNNY', 'FITNESS', 'SKILL', 'CREATIVE', 'FOOD', 'SOCIAL', 'OUTDOORS']
const EXPIRY = [
  { label: '24 hours', hours: 24 },
  { label: '2 days', hours: 48 },
  { label: '7 days', hours: 168 },
]
const titleCase = (s: string) => s.charAt(0) + s.slice(1).toLowerCase()

type Target = { type: 'USER'; userId: string } | { type: 'GROUP'; groupId: string }

export default function NewDareScreen() {
  const params = useLocalSearchParams<{ userId?: string; groupId?: string }>()
  const toast = useToast()
  const preset: Target | null = params.userId
    ? { type: 'USER', userId: String(params.userId) }
    : params.groupId
      ? { type: 'GROUP', groupId: String(params.groupId) }
      : null
  const [kind, setKind] = useState<'USER' | 'GROUP'>(preset?.type ?? 'USER')
  const [target, setTarget] = useState<Target | null>(preset)
  const [inviting, setInviting] = useState(!!preset)
  const [mode, setMode] = useState<'template' | 'custom'>('template')
  const [category, setCategory] = useState<DareCategory | undefined>(undefined)
  const [templateId, setTemplateId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [customCategory, setCustomCategory] = useState<DareCategory>('FUNNY')
  const [hours, setHours] = useState(48)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const friends = useResource(() => api.friends.list(), [])
  const groups = useResource(() => api.groups.list(), [])
  const templates = useResource(() => api.dares.templates(category), [category])
  const hints = useMemo(() => (mode === 'custom' ? policyHints(title, description) : []), [mode, title, description])

  function pickKind(next: 'USER' | 'GROUP') {
    setKind(next)
    setTarget(null)
  }

  async function submit() {
    if (inviting && !target) {
      haptic.warn()
      return setErrors({ target: 'Pick who to invite, or turn invites off' })
    }
    let content: { templateId: string } | { title: string; description: string; category: DareCategory }
    if (mode === 'template') {
      if (!templateId) {
        haptic.warn()
        return setErrors({ template: 'Pick a dare' })
      }
      content = { templateId }
    } else {
      const local = validateCustomDare({ title, description })
      if (local.title || local.description) {
        haptic.warn()
        return setErrors({ ...local })
      }
      content = { title: title.trim(), description: description.trim(), category: customCategory }
    }
    setBusy(true)
    setErrors({})
    try {
      const body: CreateDareRequest = { ...(inviting && target ? { invite: target } : {}), expiresInHours: hours, ...content }
      await api.dares.create(body)
      haptic.post()
      toast.show({ message: 'Challenge posted', tone: 'success' })
      router.back()
    } catch (e) {
      haptic.error()
      // The server is the authority on the dare policy (422 DARE_POLICY_VIOLATION).
      const server = fieldErrors(e)
      setErrors({ ...server, form: describeError(e) })
      setBusy(false)
    }
  }

  const people = friends.data?.items ?? []
  const myGroups = groups.data?.items ?? []

  return (
    <ScreenShell
      back
      title="New challenge"
      footer={<Button label="Post challenge" size="lg" fullWidth loading={busy} onPress={submit} />}
    >
      <Section label="Invite friends (optional)">
        <Text variant="caption" tone="textMuted">
          Anyone can take on your challenge. Invite a friend or group to get them started.
        </Text>
        <View style={styles.chips}>
          <Chip label="Just post it" selected={!inviting} onPress={() => { setInviting(false); setTarget(null); setErrors({}) }} />
          <Chip label="A friend" selected={inviting && kind === 'USER'} onPress={() => { setInviting(true); pickKind('USER') }} />
          <Chip label="A group" selected={inviting && kind === 'GROUP'} onPress={() => { setInviting(true); pickKind('GROUP') }} />
        </View>
        {!inviting ? null : kind === 'USER' ? (
          friends.loading && !friends.data ? (
            <Skeleton width="100%" height={40} />
          ) : friends.error ? (
            <ErrorState error={friends.error} onRetry={friends.reload} />
          ) : people.length ? (
            <View style={styles.chips}>
              {people.map((f) => (
                <Chip
                  key={f.user.id}
                  label={f.user.displayName || f.user.username}
                  selected={target?.type === 'USER' && target.userId === f.user.id}
                  onPress={() => setTarget({ type: 'USER', userId: f.user.id })}
                />
              ))}
            </View>
          ) : (
            <EmptyState
              icon="people-outline"
              title="No friends yet"
              body="Add a friend first, then dare them."
              actionLabel="Find friends"
              onAction={() => router.push('/people')}
            />
          )
        ) : groups.loading && !groups.data ? (
          <Skeleton width="100%" height={40} />
        ) : groups.error ? (
          <ErrorState error={groups.error} onRetry={groups.reload} />
        ) : myGroups.length ? (
          <View style={styles.chips}>
            {myGroups.map((g) => (
              <Chip
                key={g.id}
                label={g.name}
                selected={target?.type === 'GROUP' && target.groupId === g.id}
                onPress={() => setTarget({ type: 'GROUP', groupId: g.id })}
              />
            ))}
          </View>
        ) : (
          <EmptyState
            icon="people-circle-outline"
            title="No groups yet"
            body="Start or join a group to dare everyone in it."
            actionLabel="New group"
            onAction={() => router.push('/groups/new')}
          />
        )}
        {errors.target ? (
          <Text tone="danger" variant="caption">
            {errors.target}
          </Text>
        ) : null}
      </Section>

      <Section label="The dare">
        <View style={styles.chips}>
          <Chip label="From the library" selected={mode === 'template'} onPress={() => setMode('template')} />
          <Chip label="Write your own" selected={mode === 'custom'} onPress={() => setMode('custom')} />
        </View>
        {mode === 'template' ? (
          <>
            <View style={styles.chips}>
              <Chip label="All" selected={!category} onPress={() => setCategory(undefined)} />
              {CATEGORIES.map((c) => (
                <Chip key={c} label={titleCase(c)} selected={category === c} onPress={() => setCategory(c)} />
              ))}
            </View>
            {templates.loading && !templates.data ? (
              <Skeleton width="100%" height={80} />
            ) : templates.error ? (
              <ErrorState error={templates.error} onRetry={templates.reload} />
            ) : (
              <View style={styles.chips}>
                {(templates.data?.items ?? []).map((t) => (
                  <Chip key={t.id} label={t.title} selected={templateId === t.id} onPress={() => setTemplateId(t.id)} />
                ))}
              </View>
            )}
            {errors.template ? (
              <Text tone="danger" variant="caption">
                {errors.template}
              </Text>
            ) : null}
          </>
        ) : (
          <>
            <TextField label="Title" value={title} onChangeText={setTitle} maxLength={100} error={errors.title} />
            <TextField
              label="What they have to do"
              value={description}
              onChangeText={setDescription}
              maxLength={500}
              multiline
              error={errors.description}
            />
            <View style={styles.chips}>
              {CATEGORIES.map((c) => (
                <Chip key={c} label={titleCase(c)} selected={customCategory === c} onPress={() => setCustomCategory(c)} />
              ))}
            </View>
            {hints.map((h) => (
              <Text key={h.category} variant="caption" tone="textMuted" accessibilityLiveRegion="polite">
                Heads up: {h.label}. Wato may refuse this one.
              </Text>
            ))}
          </>
        )}
      </Section>

      <Section label="Expires in">
        <View style={styles.chips}>
          {EXPIRY.map((e) => (
            <Chip key={e.hours} label={e.label} selected={hours === e.hours} onPress={() => setHours(e.hours)} />
          ))}
        </View>
      </Section>
      {errors.form ? <Text tone="danger">{errors.form}</Text> : null}
    </ScreenShell>
  )
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.block}>
      <Text variant="label" tone="textMuted">
        {label}
      </Text>
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  block: { gap: spacing.sm },
  chips: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
})
