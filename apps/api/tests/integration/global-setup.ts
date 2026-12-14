import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createDb } from '../../src/lib/db.js'
import { seedCampuses } from '../../src/scripts/campuses.js'

/** Applies the real migrations to the test database and seeds the campuses. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL
  if (!url) {
    throw new Error(
      'TEST_DATABASE_URL is required for integration tests (see "Running the tests" in docs/API-V2.md). ' +
        'Example: postgresql://postgres:<password>@127.0.0.1:5442/wato_test',
    )
  }
  execSync('npx prisma migrate deploy', {
    cwd: fileURLToPath(new URL('../../../../', import.meta.url)),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'inherit',
  })
  const db = createDb(url, { max: 1 })
  await seedCampuses(db.prisma)
  await db.close()
}
