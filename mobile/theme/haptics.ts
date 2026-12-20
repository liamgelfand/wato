import { Platform } from 'react-native'
import * as Haptics from 'expo-haptics'

function run(fn: () => Promise<void>) {
  if (Platform.OS === 'web') return
  fn().catch(() => {})
}

// One vocabulary of haptics so the whole app feels consistent.
export const haptic = {
  /** Any tappable. Quiet. */
  press: () => run(() => Haptics.selectionAsync()),
  /** Light tap feedback for tab presses. */
  light: () => run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** Selection changes (tab, chip, page snap). */
  select: () => run(() => Haptics.selectionAsync()),
  /** Reacting to a clip. */
  react: () => run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
  /** Countdown ticks. */
  tick: () => run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** Record start/stop. */
  record: () => run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy)),
  /** Post succeeded. */
  post: () => run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  warn: () => run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
  error: () => run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
}
