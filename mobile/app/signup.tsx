import { useState } from 'react'
import { router } from 'expo-router'
import { emailSchema, passwordSchema, usernameSchema } from '@wato/contracts'
import { SocialButtons } from '../components/auth/social-buttons'
import { LegalConsent } from '../components/legal-links'
import { ScreenShell } from '../components/screen-shell'
import { Button } from '../components/ui/button'
import { Text } from '../components/ui/text'
import { TextField } from '../components/ui/text-field'
import { describeError, fieldErrors, isApiError } from '../lib/api-v2/errors'
import { checkDateOfBirth, dobMessage, maskDob } from '../lib/auth/age'
import { pendingRegistration } from '../lib/auth/pending'
import { auth } from '../lib/auth/runtime'
import { haptic } from '../theme/haptics'

type Errors = Partial<Record<'email' | 'username' | 'password' | 'dateOfBirth', string>>

function firstIssue(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.success ? undefined : result.error?.issues[0]?.message
}

export default function SignupScreen() {
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [dob, setDob] = useState('')
  const [errors, setErrors] = useState<Errors>({})
  const [busy, setBusy] = useState(false)

  async function submit() {
    const check = checkDateOfBirth(dob)
    const next: Errors = {
      email: firstIssue(emailSchema.safeParse(email.trim())) && 'Enter a valid email',
      username: firstIssue(usernameSchema.safeParse(username.trim())),
      password: firstIssue(passwordSchema.safeParse(password)),
      dateOfBirth: check.ok ? undefined : dobMessage(check.reason),
    }
    if (Object.values(next).some(Boolean) || !check.ok) {
      haptic.warn()
      setErrors(next)
      return
    }
    setErrors({})
    setBusy(true)
    try {
      await auth.register({ email: email.trim(), username: username.trim(), password, dateOfBirth: check.dob })
      pendingRegistration.set({ email: email.trim(), password })
      router.push('/verify-email')
    } catch (e) {
      haptic.error()
      const server = fieldErrors(e)
      if (isApiError(e) && e.code === 'USERNAME_TAKEN') setErrors({ username: 'That username is taken' })
      else if (isApiError(e) && e.code === 'UNDERAGE') setErrors({ dateOfBirth: dobMessage('underage') })
      else if (Object.keys(server).length) setErrors(server as Errors)
      else setErrors({ email: describeError(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <ScreenShell
      back
      title="Create your account"
      subtitle="We'll email you a code to confirm it's you."
      footer={<Button label="Continue" size="lg" fullWidth loading={busy} onPress={submit} />}
    >
      <TextField
        label="Email"
        icon="mail-outline"
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        textContentType="emailAddress"
        helper="Use your .edu address if you have one"
        error={errors.email}
      />
      <TextField
        label="Username"
        icon="at-outline"
        value={username}
        onChangeText={setUsername}
        autoCapitalize="none"
        autoCorrect={false}
        textContentType="username"
        maxLength={30}
        error={errors.username}
      />
      <TextField
        label="Password"
        icon="lock-closed-outline"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        helper="8+ characters with a letter and a number"
        error={errors.password}
      />
      <TextField
        label="Date of birth"
        icon="calendar-outline"
        value={dob}
        onChangeText={(t) => setDob(maskDob(t))}
        placeholder="YYYY-MM-DD"
        keyboardType="number-pad"
        maxLength={10}
        helper="You must be 18 or older"
        error={errors.dateOfBirth}
      />
      <Text variant="caption" tone="textMuted">
        Or skip the form:
      </Text>
      <SocialButtons />
      <LegalConsent />
    </ScreenShell>
  )
}
