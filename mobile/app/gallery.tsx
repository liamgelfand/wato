import { useState, type ReactNode } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { Redirect, router } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Avatar } from '../components/ui/avatar'
import { AvatarStack } from '../components/ui/avatar-stack'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Chip } from '../components/ui/chip'
import { Divider } from '../components/ui/divider'
import { EmptyState } from '../components/ui/empty-state'
import { IconButton } from '../components/ui/icon-button'
import { PointsPill } from '../components/ui/points-pill'
import { applyReaction, ReactionBar, type ReactionKind, type ReactionState } from '../components/ui/reaction-bar'
import { Sheet } from '../components/ui/sheet'
import { Skeleton, SkeletonCard } from '../components/ui/skeleton'
import { Text } from '../components/ui/text'
import { TextField } from '../components/ui/text-field'
import { useToast } from '../components/ui/toast'
const MOCK_PEOPLE = ['Maya Okafor', 'Théo Bergeron', 'Jordan Reyes', 'Priya Nair', 'Sam Whitlock', 'Ana Costa'].map((name) => ({ name }))
import { avatarTones, darkColors, lightColors, type SemanticColors } from '../theme/colors'
import { auditPalette } from '../theme/contrast'
import { haptic } from '../theme/haptics'
import { radii, spacing } from '../theme/layout'
import { springs } from '../theme/motion'
import { typeScale, type TextVariant } from '../theme/typography'
import { ThemeProvider, useTheme } from '../theme/use-theme'

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text variant="overline" tone="textMuted">
        {title}
      </Text>
      {children}
    </View>
  )
}

const SWATCHES: (keyof SemanticColors)[] = [
  'surface',
  'surfaceRaised',
  'surfaceSunken',
  'border',
  'borderStrong',
  'borderSubtle',
  'borderCard',
  'borderControl',
  'borderInput',
  'borderSelected',
  'text',
  'textMuted',
  'textFaint',
  'accent',
  'accentPressed',
  'accentSubtle',
  'accentText',
  'danger',
  'success',
]

function Swatches() {
  const { colors, isDark } = useTheme()
  const palette = isDark ? darkColors : lightColors
  const audit = auditPalette(palette as unknown as Record<string, string>)
  const failing = audit.filter((r) => !r.pass)
  return (
    <View style={{ gap: spacing.sm }}>
      <View style={styles.wrap}>
        {SWATCHES.map((key) => (
          <View key={key} style={styles.swatch} accessible accessibilityLabel={`${key} ${palette[key]}`}>
            <View style={[styles.chipColor, { backgroundColor: palette[key], borderColor: colors.borderStrong }]} />
            <Text variant="caption" numberOfLines={1}>
              {key}
            </Text>
            <Text variant="caption" tone="textMuted">
              {palette[key]}
            </Text>
          </View>
        ))}
      </View>
      <Text variant="caption" tone={failing.length ? 'danger' : 'success'}>
        WCAG AA: {audit.length - failing.length}/{audit.length} pairs pass
        {failing.length ? ` — fails: ${failing.map((f) => `${f.fg}/${f.bg}`).join(', ')}` : ''}
      </Text>
      <View style={styles.wrap}>
        {avatarTones.map((tone, i) => (
          <Avatar key={tone} name={['Ana Costa', 'Ben Lee', 'Cy Park', 'Di Wu', 'Eli Roy', 'Fay Kim'][i]} size={36} />
        ))}
      </View>
    </View>
  )
}

function TypeScale() {
  const names = Object.keys(typeScale) as TextVariant[]
  return (
    <View style={{ gap: spacing.sm + 2 }}>
      {names.map((v) => (
        <View key={v}>
          <Text variant="caption" tone="textMuted">
            {v} · {typeScale[v].fontSize}/{typeScale[v].lineHeight}
          </Text>
          <Text variant={v}>{v === 'stat' ? '12,480 pts · 1,024' : v === 'overline' ? 'Dare of the night' : 'Eat a whole lemon'}</Text>
        </View>
      ))}
    </View>
  )
}

function MotionDemo() {
  const { colors } = useTheme()
  const x = useSharedValue(0)
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }))
  return (
    <View style={{ gap: spacing.sm }}>
      <View style={[styles.track, { backgroundColor: colors.surfaceSunken }]}>
        <Animated.View style={[styles.puck, { backgroundColor: colors.accent }, style]} />
      </View>
      <View style={styles.wrap}>
        {(Object.keys(springs) as (keyof typeof springs)[]).map((name) => (
          <Chip
            key={name}
            label={name}
            onPress={() => {
              x.value = 0
              x.value = withSpring(200, springs[name])
            }}
          />
        ))}
      </View>
    </View>
  )
}

function Components() {
  const { colors } = useTheme()
  const toast = useToast()
  const [loading, setLoading] = useState(false)
  const [sheet, setSheet] = useState(false)
  const [text, setText] = useState('')
  const [points, setPoints] = useState(250)
  const [reactions, setReactions] = useState<ReactionState>({
    counts: { fire: 12, dead: 1480, wow: 3, w: 0 },
    mine: null,
  })

  return (
    <View style={{ gap: spacing.lg }}>
      <Section title="Buttons">
        <View style={styles.wrap}>
          <Button label="Primary" onPress={() => {}} />
          <Button label="Secondary" variant="secondary" onPress={() => {}} />
          <Button label="Ghost" variant="ghost" onPress={() => {}} />
          <Button label="Delete" variant="destructive" icon="trash" onPress={() => {}} />
        </View>
        <View style={styles.wrap}>
          <Button
            label="Loading"
            loading={loading}
            icon="paper-plane"
            onPress={() => {
              setLoading(true)
              setTimeout(() => setLoading(false), 1500)
            }}
          />
          <Button label="Disabled" disabled onPress={() => {}} />
        </View>
        <Button label="Large full width" size="lg" fullWidth onPress={() => {}} />
      </Section>

      <Section title="Icon buttons · chips · badges">
        <View style={[styles.wrap, { alignItems: 'center' }]}>
          <IconButton icon="share-outline" label="Share" />
          <IconButton icon="chatbubble-outline" label="Comment" variant="filled" />
          <View style={{ backgroundColor: '#222', borderRadius: radii.full }}>
            <IconButton icon="close" label="Close" variant="video" />
          </View>
          <Badge count={3} />
          <Badge count={128} tone="danger" />
          <Badge />
        </View>
        <ChipRow />
      </Section>

      <Section title="Avatars">
        <View style={[styles.wrap, { alignItems: 'center' }]}>
          <Avatar name="Maya Okafor" size={56} />
          <Avatar name="Théo" size={40} />
          <Avatar name="Broken Image" uri="https://invalid.example/none.png" size={40} />
          <AvatarStack people={MOCK_PEOPLE} max={4} />
        </View>
      </Section>

      <Section title="Points · reactions">
        <View style={[styles.wrap, { alignItems: 'center' }]}>
          <PointsPill points={points} size="md" />
          <PointsPill points={points} />
          <View style={{ backgroundColor: '#1d2a33', padding: spacing.sm, borderRadius: radii.md }}>
            <PointsPill points={points} variant="dark" />
          </View>
          <Button label="+50" variant="secondary" onPress={() => setPoints((p) => p + 50)} />
        </View>
        <ReactionBar
          orientation="horizontal"
          state={reactions}
          onReact={(kind: ReactionKind) => setReactions((s) => applyReaction(s, kind))}
        />
      </Section>

      <Section title="Text field">
        <TextField label="Dare title" placeholder="Eat a lemon" value={text} onChangeText={setText} icon="flash-outline" helper="Keep it under 60 characters." />
        <TextField label="Group code" value="WATO-??" error="That code doesn't exist" onChangeText={() => {}} />
      </Section>

      <Section title="Skeleton · divider · empty">
        <SkeletonCard />
        <View style={styles.wrap}>
          <Skeleton width={120} height={14} />
          <Skeleton width={60} height={14} />
        </View>
        <Divider />
        <View style={[styles.emptyBox, { borderColor: colors.border }]}>
          <EmptyState icon="videocam-outline" title="Nothing here yet" body="Dares your group posts will show up here." actionLabel="Start a dare" onAction={() => {}} />
        </View>
      </Section>

      <Section title="Toast · sheet · haptics">
        <View style={styles.wrap}>
          <Button label="Toast" variant="secondary" onPress={() => toast.show({ message: 'Link copied' })} />
          <Button label="Success" variant="secondary" onPress={() => toast.show({ message: 'Posted to Storrs 4B', tone: 'success' })} />
          <Button label="Error" variant="secondary" onPress={() => toast.show({ message: "Couldn't send that", tone: 'error' })} />
          <Button label="Sheet" variant="secondary" onPress={() => setSheet(true)} />
        </View>
        <View style={styles.wrap}>
          {(['press', 'select', 'react', 'tick', 'record', 'post', 'warn', 'error'] as const).map((h) => (
            <Chip key={h} label={h} onPress={() => haptic[h]()} />
          ))}
        </View>
      </Section>

      <Sheet visible={sheet} onClose={() => setSheet(false)} title="Sheet">
        <Text tone="textMuted">Drag the handle down, tap outside, or press back to dismiss.</Text>
        <View style={{ height: spacing.md }} />
        <Button label="Done" onPress={() => setSheet(false)} fullWidth />
      </Sheet>
    </View>
  )
}

function ChipRow() {
  const [selected, setSelected] = useState('Funny')
  return (
    <View style={styles.wrap}>
      {['Funny', 'Fitness', 'Skill'].map((c) => (
        <Chip key={c} label={c} selected={selected === c} onPress={() => setSelected(c)} />
      ))}
    </View>
  )
}

function Panel({ scheme }: { scheme: 'dark' | 'light' }) {
  return (
    <ThemeProvider forceScheme={scheme}>
      <PanelBody scheme={scheme} />
    </ThemeProvider>
  )
}

function PanelBody({ scheme }: { scheme: 'dark' | 'light' }) {
  const { colors } = useTheme()
  return (
    <View style={[styles.panel, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Text variant="hero">{scheme === 'dark' ? 'Dark' : 'Light'}</Text>
      <Section title="Color">
        <Swatches />
      </Section>
      <Section title="Type">
        <TypeScale />
      </Section>
      <Section title="Motion (springs)">
        <MotionDemo />
      </Section>
      <Components />
    </View>
  )
}

export default function GalleryScreen() {
  const insets = useSafeAreaInsets()
  const { colors, isDark } = useTheme()
  if (!__DEV__) return <Redirect href="/" />

  return (
    <View style={[styles.fill, { backgroundColor: colors.surfaceSunken }]}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm, borderBottomColor: colors.border }]}>
        <IconButton icon="chevron-back" label="Back" onPress={() => router.back()} />
        <Text variant="heading">Design gallery</Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: spacing.md, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }}>
        <Panel scheme="dark" />
        <Panel scheme="light" />
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  panel: { borderRadius: radii.xl, borderWidth: 1, padding: spacing.md, gap: spacing.lg },
  section: { gap: spacing.sm + 2 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  swatch: { width: 100, gap: 2 },
  chipColor: { height: 36, borderRadius: radii.sm, borderWidth: 1, marginBottom: 4 },
  track: { height: 44, borderRadius: radii.md, justifyContent: 'center', paddingHorizontal: 4 },
  puck: { width: 36, height: 36, borderRadius: radii.sm },
  emptyBox: { height: 300, borderWidth: 1, borderRadius: radii.lg, overflow: 'hidden' },
})
