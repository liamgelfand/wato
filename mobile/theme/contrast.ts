function channel(v: number) {
  const s = v / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

function luminance(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
}

/** WCAG 2.x contrast ratio between two #rrggbb colors. */
export function contrastRatio(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

type Palette = Record<string, string>

/** Pairs [foreground, background, minimum ratio] that must hold in every theme. */
export const requiredPairs: [string, string, number][] = [
  ['text', 'surface', 4.5],
  ['text', 'surfaceRaised', 4.5],
  ['textMuted', 'surface', 4.5],
  ['textMuted', 'surfaceRaised', 4.5],
  ['textMuted', 'surfaceSunken', 4.5],
  ['accentText', 'surface', 4.5],
  ['accentText', 'surfaceRaised', 4.5],
  ['onAccent', 'accent', 4.5],
  ['onAccent', 'accentPressed', 4.5],
  ['accentText', 'accentSubtle', 4.5],
  ['danger', 'surface', 4.5],
  ['danger', 'surfaceRaised', 4.5],
  ['onDanger', 'danger', 4.5],
  ['success', 'surface', 4.5],
  ['success', 'surfaceRaised', 4.5],
  ['onSuccess', 'success', 4.5],
  // Card/control borders are decorative (WCAG 1.4.11 exempts them); input borders must hit 3:1.
  ['borderInput', 'surface', 3],
  ['borderInput', 'surfaceRaised', 3],
  ['borderSelected', 'surface', 3],
  ['borderSelected', 'surfaceRaised', 3],
]

export function auditPalette(palette: Palette) {
  return requiredPairs.map(([fg, bg, min]) => {
    const ratio = contrastRatio(palette[fg], palette[bg])
    return { fg, bg, min, ratio, pass: ratio >= min }
  })
}
