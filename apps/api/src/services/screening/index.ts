import { createFakeScreening } from './fake.js'
import type { Screening } from './types.js'

export type { ScreenResult, ScreenVerdict, Screening, TextKind, TextScreen, VideoModeration } from './types.js'

/**
 * No hosted provider is integrated yet, so every environment uses the blocklist text screen and a
 * pass-through video moderation. Swap in a real `VideoModeration` here (see docs/API-V2.md).
 */
export function createScreening(): Screening {
  return createFakeScreening()
}
