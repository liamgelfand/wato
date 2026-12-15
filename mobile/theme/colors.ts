// Semantic palette. Dark is the primary design target; light is a full peer.
// Components must read colors from useTheme() — never hard-code hex values.
// Contrast pairs are audited by `npm run check:contrast` (WCAG AA).

export type SemanticColors = {
  surface: string
  surfaceRaised: string
  surfaceSunken: string
  /** Dark mode elevation step above surfaceRaised (menus, popovers). No shadows in dark. */
  surfaceOverlay: string
  /** Dividers and list-row separators. Hairline. */
  borderSubtle: string
  /** Cards, sheets, tiles. Hairline. */
  borderCard: string
  /** Chips, secondary buttons, avatars, pills. Hairline to 1. */
  borderControl: string
  /** Text fields. Solid; >= 3:1 on surface and surfaceRaised (WCAG 1.4.11). */
  borderInput: string
  /** Selected and focus states (2px). */
  borderSelected: string
  /** Edge of translucent/blurred chrome. */
  borderGlass: string
  /** Tint laid over blurred chrome. */
  glassTint: string
  /** Shadow color for light-mode elevation; unused in dark. */
  shadow: string
  /** Skeleton base and shimmer fills. */
  skeletonBase: string
  skeletonShimmer: string
  /** Aliases kept for older call sites: border = borderCard, borderStrong = borderControl. */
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
  /** Pill/chip chrome over video. */
  videoPill: string
  videoPillBorder: string
}

export const darkColors: SemanticColors = {
  surface: '#0C0B0A',
  surfaceRaised: '#171513',
  surfaceSunken: '#070606',
  surfaceOverlay: '#211F1C',
  borderSubtle: 'rgba(255,245,235,0.06)',
  borderCard: 'rgba(255,245,235,0.10)',
  borderControl: 'rgba(255,245,235,0.16)',
  borderInput: '#7D776D',
  borderSelected: '#FF5B2E',
  borderGlass: 'rgba(255,255,255,0.18)',
  glassTint: 'rgba(12,11,10,0.55)',
  shadow: '#000000',
  skeletonBase: 'rgba(255,255,255,0.06)',
  skeletonShimmer: 'rgba(255,255,255,0.12)',
  border: 'rgba(255,245,235,0.10)',
  borderStrong: 'rgba(255,245,235,0.16)',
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
  videoPill: 'rgba(0,0,0,0.45)',
  videoPillBorder: 'rgba(255,255,255,0.28)',
}

export const lightColors: SemanticColors = {
  surface: '#F6F3EC',
  surfaceRaised: '#FFFFFF',
  surfaceSunken: '#ECE8DE',
  surfaceOverlay: '#FFFFFF',
  borderSubtle: 'rgba(30,20,0,0.06)',
  borderCard: 'rgba(30,20,0,0.08)',
  borderControl: 'rgba(30,20,0,0.12)',
  borderInput: '#8A8374',
  borderSelected: '#CF3510',
  borderGlass: 'rgba(255,255,255,0.6)',
  glassTint: 'rgba(246,243,236,0.6)',
  shadow: '#1E1400',
  skeletonBase: 'rgba(30,20,0,0.06)',
  skeletonShimmer: 'rgba(30,20,0,0.12)',
  border: 'rgba(30,20,0,0.08)',
  borderStrong: 'rgba(30,20,0,0.12)',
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
  videoPill: 'rgba(0,0,0,0.45)',
  videoPillBorder: 'rgba(255,255,255,0.28)',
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
    shimmerBase: c.skeletonBase,
    shimmerHighlight: c.skeletonShimmer,
    tabBar: c.surface,
    headerBlur: c.surface,
  }
}

export const darkAppColors = withLegacy(darkColors, true)
export const lightAppColors = withLegacy(lightColors, false)
