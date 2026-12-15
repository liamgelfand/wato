import { StyleSheet, View } from 'react-native'
import { LEGAL_LINKS, legalUrl, type LegalLinkId } from '../lib/legal'
import { spacing } from '../theme/layout'
import { Text } from './ui/text'

async function open(id: LegalLinkId) {
  const WebBrowser = await import('expo-web-browser')
  await WebBrowser.openBrowserAsync(legalUrl(id))
}

/** "By continuing you agree to the Terms and Privacy Policy", shown wherever an account can be created. */
export function LegalConsent() {
  return (
    <Text variant="caption" tone="textMuted" style={styles.center}>
      By continuing you confirm you are 18 or older and agree to the{' '}
      <Text variant="caption" tone="accentText" accessibilityRole="link" onPress={() => open('terms')}>
        Terms
      </Text>{' '}
      and{' '}
      <Text variant="caption" tone="accentText" accessibilityRole="link" onPress={() => open('privacy')}>
        Privacy Policy
      </Text>
      .
    </Text>
  )
}

/** The full set of policy and support links, for Settings. */
export function LegalLinks() {
  return (
    <View style={styles.row}>
      {LEGAL_LINKS.map((l) => (
        <Text key={l.id} tone="accentText" accessibilityRole="link" onPress={() => open(l.id)}>
          {l.label}
        </Text>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  center: { textAlign: 'center' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg },
})
