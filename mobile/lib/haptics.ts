import { haptic } from '../theme/haptics'

// Legacy helpers; prefer `haptic` from theme/haptics in new code.
export const hapticLight = async () => haptic.press()
export const hapticMedium = async () => haptic.react()
export const hapticHeavy = async () => haptic.record()
export const hapticSuccess = async () => haptic.post()
export const hapticError = async () => haptic.error()
export const hapticSelection = async () => haptic.select()
