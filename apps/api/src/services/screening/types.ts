export type ScreenVerdict = 'PASS' | 'REVIEW' | 'BLOCK'

export interface ScreenResult {
  verdict: ScreenVerdict
  /** Machine-readable reasons, e.g. `blocklist`. Never shown to the author verbatim. */
  labels: string[]
}

export type TextKind = 'dare' | 'caption' | 'comment' | 'message'

/** Pre-post text screening. BLOCK refuses the content; REVIEW posts it held for a moderator. */
export interface TextScreen {
  screenText(input: { kind: TextKind; text: string }): Promise<ScreenResult>
}

/**
 * Pre-post video moderation provider (a hosted classifier in production). It runs when the transcoded
 * clip becomes ready and before it is posted. A thrown error is treated as REVIEW (fail closed).
 */
export interface VideoModeration {
  screenVideo(input: { attemptId: string; streamUid: string }): Promise<ScreenResult>
}

export interface Screening {
  text: TextScreen
  video: VideoModeration
}
