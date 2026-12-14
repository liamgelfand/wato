import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import pg from 'pg'

export type Db = PrismaClient

/** Same wiring as the root `lib/db.ts` (Prisma 7 + pg adapter), without Next.js globals. */
export function createDb(databaseUrl: string, opts: { max?: number } = {}) {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: opts.max ?? 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  })
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool), log: ['error'] })
  return {
    prisma,
    async close() {
      await prisma.$disconnect()
      await pool.end()
    },
  }
}
