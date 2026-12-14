// Semantic palette. Dark is the primary design target; light is a full peer.
// Components must read colors from useTheme() — never hard-code hex values.
// Contrast pairs are audited by `npm run check:contrast` (WCAG AA).

export type SemanticColors = {
  surface: string
  surfaceRaised: string
  surfaceSunken: string
  border: string
  borderStrong: string
  text: string
  textMuted: string
  /** Decorative only (placeholders, disabled). Does NOT meet AA for text. */
  textFaint: string
  accent: string
  accentPressed: string
  onAccent: string
  accentSubtle: string
  /** Accent used as text/icon on `surface`; AA on surface and surfaceRaised. */
  accentText: string
  danger: string
  onDanger: string
  success: string
  onSuccess: string
  scrim: string
  /** Text/icons drawn over video. Always light, independent of theme. */
  onVideo: string
  onVideoMuted: string
}

export const darkColors: SemanticColors = {
  surface: '#0C0B0A',
  surfaceRaised: '#171513',
  surfaceSunken: '#070606',
  border: '#2B2825',
  borderStrong: '#413D38',
  text: '#F5F2EC',
  textMuted: '#A39E95',
  textFaint: '#6F6A62',
  accent: '#FF5B2E',
  accentPressed: '#E24A1F',
  onAccent: '#140703',
  accentSubtle: '#3A1A10',
  accentText: '#FF7A52',
  danger: '#FF6B6B',
  onDanger: '#1A0505',
  success: '#3FD68A',
  onSuccess: '#04170C',
  scrim: 'rgba(0,0,0,0.62)',
  onVideo: '#FFFFFF',
  onVideoMuted: 'rgba(255,255,255,0.78)',
}

export const lightColors: SemanticColors = {
  surface: '#F6F3EC',
  surfaceRaised: '#FFFFFF',
  surfaceSunken: '#ECE8DE',
  border: '#DCD6C8',
  borderStrong: '#BDB6A5',
  text: '#15130F',
  textMuted: '#5E5A50',
  textFaint: '#8F897B',
  accent: '#CF3510',
  accentPressed: '#AE2B0B',
  onAccent: '#FFFFFF',
  accentSubtle: '#FBE3DB',
  accentText: '#B72D0C',
  danger: '#BD1F2D',
  onDanger: '#FFFFFF',
  success: '#14703F',
  onSuccess: '#FFFFFF',
  scrim: 'rgba(0,0,0,0.5)',
  onVideo: '#FFFFFF',
  onVideoMuted: 'rgba(255,255,255,0.78)',
}

/** Muted tones for initials avatars; all carry white text at AA. */
export const avatarTones = [
  '#8A3B22',
  '#2F5D50',
  '#4A4E8F',
  '#7A4B12',
  '#5E3A6B',
  '#2E5A7A',
] as const

export const avatarText = '#FFFFFF'

/** Deprecated shape used by pre-v2 screens (`colors.primary`, `colors.card`...). */
export type LegacyColors = {
  background: string
  foreground: string
  card: string
  cardElevated: string
  muted: string
  mutedForeground: string
  primary: string
  primaryDark: string
  primaryForeground: string
  primaryLight: string
  accentForeground: string
  successBg: string
  warning: string
  warningBg: string
  destructive: string
  destructiveBg: string
  overlay: string
  overlayLight: string
  shimmerBase: string
  shimmerHighlight: string
  tabBar: string
  headerBlur: string
}

export type AppColors = SemanticColors & LegacyColors

function withLegacy(c: SemanticColors, dark: boolean): AppColors {
  return {
    ...c,
    background: c.surface,
    foreground: c.text,
    card: c.surfaceRaised,
    cardElevated: c.surfaceRaised,
    muted: c.surfaceSunken,
    mutedForeground: c.textMuted,
    primary: c.accent,
    primaryDark: c.accentPressed,
    primaryForeground: c.onAccent,
    primaryLight: c.accentSubtle,
    accentForeground: c.accentText,
    successBg: dark ? '#0A2818' : '#D8F3DC',
    warning: dark ? '#FBBF24' : '#92400E',
    warningBg: dark ? '#1C1505' : '#FEF3C7',
    destructive: c.danger,
    destructiveBg: dark ? '#2A0808' : '#FEE2E2',
    overlay: dark ? 'rgba(0,0,0,0.7)' : 'rgba(0,0,0,0.55)',
    overlayLight: dark ? 'rgba(0,0,0,0.4)' : 'rgba(0,0,0,0.25)',
    shimmerBase: c.surfaceSunken,
    shimmerHighlight: c.border,
    tabBar: c.surface,
    headerBlur: c.surface,
  }
}

export const darkAppColors = withLegacy(darkColors, true)
export const lightAppColors = withLegacy(lightColors, false)
