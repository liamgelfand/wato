import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { auth } from '../../lib/auth/runtime'
import type { SocialResult } from '../../lib/auth/auth-service'
import { socialProviders, type SocialAuthProvider } from '../../lib/auth/providers'
import { describeError } from '../../lib/api-v2/errors'
import { haptic } from '../../theme/haptics'
import { spacing } from '../../theme/layout'
import { Button } from '../ui/button'
import { useToast } from '../ui/toast'
import { DobSheet } from './dob-sheet'

const LABEL = { apple: 'Continue with Apple', google: 'Continue with Google' } as const
const ICON = { apple: 'logo-apple', google: 'logo-google' } as const

/** Apple / Google buttons. A new provider account is asked for a date of birth (18+ gate) before it is created. */
export function SocialButtons({ providers = socialProviders }: { providers?: SocialAuthProvider[] }) {
  const toast = useToast()
  const [available, setAvailable] = useState<SocialAuthProvider[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [pending, setPending] = useState<Extract<SocialResult, { status: 'needsDateOfBirth' }> | null>(null)

  useEffect(() => {
    let live = true
    Promise.all(providers.map((p) => p.isAvailable().catch(() => false))).then((ok) => {
      if (live) setAvailable(providers.filter((_, i) => ok[i]))
    })
    return () => {
      live = false
    }
  }, [providers])

  async function run(id: string, fn: () => Promise<SocialResult>) {
    setBusy(id)
    try {
      const res = await fn()
      if (res.status === 'needsDateOfBirth') setPending(res)
      else if (res.status === 'signedIn') haptic.post()
    } catch (e) {
      haptic.error()
      toast.show({ message: describeError(e, 'Sign-in failed. Try again.'), tone: 'error' })
    } finally {
      setBusy(null)
    }
  }

  if (available.length === 0) return null
  return (
    <View style={styles.wrap}>
      {available.map((p) => (
        <Button
          key={p.id}
          label={LABEL[p.id]}
          icon={ICON[p.id]}
          variant="secondary"
          size="lg"
          fullWidth
          loading={busy === p.id}
          disabled={!!busy}
          onPress={() => run(p.id, () => auth.socialSignIn(p))}
        />
      ))}
      <DobSheet
        visible={!!pending}
        onClose={() => setPending(null)}
        onSubmit={async (dob) => {
          const current = pending
          if (!current) return
          setPending(null)
          await run('dob', () => current.complete(dob))
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({ wrap: { gap: spacing.sm } })
