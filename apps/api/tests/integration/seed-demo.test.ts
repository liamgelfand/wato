import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb } from '../../src/lib/db.js'
import { DARES, DEMO_EMAIL_DOMAIN, DEMO_GROUP_PREFIX, seedDemo } from '../../src/scripts/demo-data.js'
import { postedAttemptsWhere } from '../../src/services/dares.js'
import { pw } from '../helpers.js'

const url = process.env.TEST_DATABASE_URL as string
const handle = createDb(url, { max: 2 })
const db = handle.prisma
const password = pw('seed')

async function counts() {
  const demoUsers = { email: { endsWith: `@${DEMO_EMAIL_DOMAIN}` } }
  return {
    users: await db.user.count({ where: demoUsers }),
    groups: await db.group.count({ where: { slug: { startsWith: DEMO_GROUP_PREFIX } } }),
    friendships: await db.friendship.count({ where: { requester: demoUsers } }),
    dares: await db.dare.count({ where: { giver: demoUsers } }),
    attempts: await db.dareAttempt.count({ where: { user: demoUsers } }),
    clips: await db.clip.count({ where: { attempt: { user: demoUsers } } }),
  }
}

// Removes only demo rows (everything cascades from users and groups) so other suites see a clean database.
async function cleanup() {
  await db.group.deleteMany({ where: { slug: { startsWith: DEMO_GROUP_PREFIX } } })
  await db.user.deleteMany({ where: { email: { endsWith: `@${DEMO_EMAIL_DOMAIN}` } } })
}

beforeAll(cleanup)
afterAll(async () => {
  await cleanup()
  await handle.close()
})

describe('demo seed against Postgres', () => {
  it('is idempotent', async () => {
    const first = await seedDemo(db, { password })
    const after1 = await counts()
    await seedDemo(db, { password })
    expect(await counts()).toEqual(after1)
    expect(after1).toMatchObject({ users: first.users, groups: first.groups, dares: DARES.length, attempts: first.attempts, clips: first.clips })
  })

  it('covers every challenge state with private responses and feed-visible clips', async () => {
    const now = new Date()
    const demo = { giver: { email: { endsWith: `@${DEMO_EMAIL_DOMAIN}` } } }
    const pending = await db.dare.count({ where: { ...demo, status: 'OPEN', expiresAt: { gt: now }, responses: { none: {} }, attempts: { none: {} } } })
    const accepted = await db.dareResponse.count({ where: { response: 'ACCEPTED', dare: { ...demo, attempts: { none: {} } } } })
    const declined = await db.dareResponse.count({ where: { response: 'DECLINED', dare: demo } })
    const open = await db.dare.count({ where: { ...demo, targetUserId: null, groupId: null, status: 'OPEN', expiresAt: { gt: now } } })
    const multi = (await db.dareAttempt.groupBy({ by: ['dareId'], where: { status: 'POSTED', dare: demo }, _count: true })).filter((g) => g._count > 1)
    const expired = await db.dare.count({ where: { ...demo, status: 'OPEN', expiresAt: { lte: now } } })
    const posted = await db.dareAttempt.count({ where: { status: 'POSTED', dare: demo } })
    for (const n of [pending, accepted, declined, open, expired, posted, multi.length]) expect(n).toBeGreaterThan(0)
    expect(await db.dareAttempt.count({ where: { status: 'REMOVED', dare: demo } })).toBeGreaterThan(0)

    const avery = await db.user.findUniqueOrThrow({ where: { email: `avery.demo@${DEMO_EMAIL_DOMAIN}` } })
    const feed = await db.dareAttempt.findMany({ where: await postedAttemptsWhere(db, avery.id, { scope: 'all' }) })
    expect(feed.length).toBeGreaterThanOrEqual(4)
    expect(feed.every((a) => a.status !== 'REMOVED')).toBe(true)
  })

  it('refuses in production without touching the database', async () => {
    await expect(seedDemo(db, { password, env: { NODE_ENV: 'production' } })).rejects.toThrow(/production/)
  })
})
