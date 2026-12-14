// WCAG AA audit of the semantic palettes. Run: npm run check:contrast
import { darkColors, lightColors, avatarTones, avatarText } from '../theme/colors.ts'
import { auditPalette, contrastRatio } from '../theme/contrast.ts'

let failed = 0
for (const [name, palette] of [['dark', darkColors], ['light', lightColors]]) {
  for (const r of auditPalette(palette)) {
    if (!r.pass) failed++
    console.log(`${r.pass ? 'ok  ' : 'FAIL'} ${name.padEnd(5)} ${r.fg} on ${r.bg}: ${r.ratio.toFixed(2)} (min ${r.min})`)
  }
}
for (const tone of avatarTones) {
  const ratio = contrastRatio(avatarText, tone)
  if (ratio < 4.5) failed++
  console.log(`${ratio >= 4.5 ? 'ok  ' : 'FAIL'} avatar ${tone}: ${ratio.toFixed(2)}`)
}
process.exit(failed ? 1 : 0)
