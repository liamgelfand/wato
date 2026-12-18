import { createDb } from '../lib/db.js'
import { resolveMediaRoot } from '../services/media/local.js'
import { assertNotProduction, resolveDemoPassword, seedDemo } from './demo-data.js'

assertNotProduction()
const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is required')
const { password, generated } = resolveDemoPassword()
const mediaRoot = process.env.MEDIA_PROVIDER === 'local' ? resolveMediaRoot(process.env.LOCAL_MEDIA_DIR) : undefined

const { prisma, close } = createDb(url, { max: 1 })
try {
  const summary = await seedDemo(prisma, { password, ...(mediaRoot && { mediaRoot }) })
  console.log('demo data seeded', summary)
  if (mediaRoot) console.log(`local media: ${mediaRoot} (run "npm run seed:media" first if clips have no video)`)
  console.log('demo logins: <name>.demo@example.edu (for example avery.demo@example.edu)')
  console.log(generated ? `generated demo password (shown once): ${password}` : 'demo password: taken from DEMO_PASSWORD')
} finally {
  await close()
}
