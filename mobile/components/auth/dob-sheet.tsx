import { useState } from 'react'
import { View } from 'react-native'
import { checkDateOfBirth, dobMessage, maskDob } from '../../lib/auth/age'
import { haptic } from '../../theme/haptics'
import { spacing } from '../../theme/layout'
import { Button } from '../ui/button'
import { Sheet } from '../ui/sheet'
import { Text } from '../ui/text'
import { TextField } from '../ui/text-field'

type Props = {
  visible: boolean
  onClose: () => void
  /** Called with a validated 18+ date of birth (YYYY-MM-DD). */
  onSubmit: (dob: string) => void
}

/** The 18+ gate for social sign-up, where there is no form to ask in. */
export function DobSheet({ visible, onClose, onSubmit }: Props) {
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | undefined>()

  function submit() {
    const check = checkDateOfBirth(value)
    if (!check.ok) {
      haptic.warn()
      setError(dobMessage(check.reason))
      return
    }
    setError(undefined)
    onSubmit(check.dob)
  }

  return (
    <Sheet visible={visible} onClose={onClose} title="One more thing">
      <View style={{ gap: spacing.md }}>
        <Text tone="textMuted">Wato is for people 18 and over. Enter your date of birth to create your account.</Text>
        <TextField
          label="Date of birth"
          placeholder="YYYY-MM-DD"
          keyboardType="number-pad"
          value={value}
          onChangeText={(t) => setValue(maskDob(t))}
          error={error}
          maxLength={10}
          autoFocus
        />
        <Button label="Continue" size="lg" fullWidth onPress={submit} />
      </View>
    </Sheet>
  )
}
