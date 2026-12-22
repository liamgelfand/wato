// Renders assets/icon-src/*.svg into the PNGs referenced by app.json.
// Run: node scripts/generate-icons.mjs
import sharp from 'sharp'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const src = (f) => fileURLToPath(new URL(`../assets/icon-src/${f}`, import.meta.url))
const out = (f) => fileURLToPath(new URL(`../assets/${f}`, import.meta.url))

const jobs = [
  ['icon.svg', 'icon.png', 1024, true],
  ['foreground.svg', 'adaptive-icon.png', 1024, false],
  ['foreground.svg', 'splash-icon.png', 1024, false],
  ['icon.svg', 'favicon.png', 196, true],
]

for (const [from, to, size, opaque] of jobs) {
  let img = sharp(await readFile(src(from)), { density: 384 }).resize(size, size)
  if (opaque) img = img.flatten({ background: '#0C0B0A' }).removeAlpha()
  await img.png().toFile(out(to))
  console.log(`${to} ${size}x${size}`)
}
