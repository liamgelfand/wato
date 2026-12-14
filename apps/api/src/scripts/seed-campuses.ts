import { createDb } from '../lib/db.js'
import { seedCampuses } from './campuses.js'

const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is required')

const { prisma, close } = createDb(url, { max: 1 })
try {
  await seedCampuses(prisma)
  console.log('campuses seeded')
} finally {
  await close()
}
