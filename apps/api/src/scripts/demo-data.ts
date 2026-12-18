import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import type { DareCategory } from '@wato/contracts'
import type { Db } from '../lib/db.js'
import { findTemplate } from '../services/dare-templates.js'
import { mp4DurationSec } from '../services/media/mp4.js'
import { seedCampuses } from './campuses.js'

/**
 * Demo data for local development and CI: one believable UConn campus with clearly fake people.
 * Everything is keyed by a deterministic id, email or slug, so reruns update in place and never duplicate.
 * Emails use the reserved example.edu domain; nobody here is a real person.
 */

export const DEMO_EMAIL_DOMAIN = 'example.edu'
export const DEMO_GROUP_PREFIX = 'demo-'
const MIN_PASSWORD_LENGTH = 12

export function assertNotProduction(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV === 'production') throw new Error('Refusing to seed demo data: NODE_ENV is "production"')
}

/** DEMO_PASSWORD from the environment, or a fresh random one (returned so the CLI can print it once). */
export function resolveDemoPassword(env: NodeJS.ProcessEnv = process.env): { password: string; generated: boolean } {
  const given = env.DEMO_PASSWORD?.trim()
  if (given) {
    if (given.length < MIN_PASSWORD_LENGTH) throw new Error(`DEMO_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters`)
    return { password: given, generated: false }
  }
  return { password: randomBytes(15).toString('base64url'), generated: true }
}

const USERS = [
  { u: 'avery', name: 'Avery Demo', bio: 'Demo account. Fake person, real husky energy.' },
  { u: 'blake', name: 'Blake Demo', bio: 'Demo account. Dining hall critic.' },
  { u: 'casey', name: 'Casey Demo', bio: 'Demo account. Wall sit record holder (fictional).' },
  { u: 'dana', name: 'Dana Demo', bio: 'Demo account. Bottle flip enthusiast.' },
  { u: 'eli', name: 'Eli Demo', bio: 'Demo account. Whiteboard artist.' },
  { u: 'finn', name: 'Finn Demo', bio: 'Demo account. Frisbee club.' },
  { u: 'gia', name: 'Gia Demo', bio: 'Demo account. Cooks in a dorm kitchenette.' },
  { u: 'hugo', name: 'Hugo Demo', bio: 'Demo account. Library regular.' },
  { u: 'ivy', name: 'Ivy Demo', bio: 'Demo account. Golden hour chaser.' },
  { u: 'jonah', name: 'Jonah Demo', bio: 'Demo account. Juggling in progress.' },
  { u: 'kira', name: 'Kira Demo', bio: 'Demo account. Theme songs on request.' },
  { u: 'leo', name: 'Leo Demo', bio: 'Demo account. Blocked by someone, for testing.' },
] as const
type U = (typeof USERS)[number]['u']

const email = (u: string) => `${u}.demo@${DEMO_EMAIL_DOMAIN}`
const username = (u: string) => `demo_${u}`

const FRIENDS: [U, U, 'ACCEPTED' | 'PENDING' | 'DECLINED'][] = [
  ['avery', 'blake', 'ACCEPTED'], ['avery', 'dana', 'ACCEPTED'], ['avery', 'casey', 'ACCEPTED'],
  ['blake', 'casey', 'ACCEPTED'], ['casey', 'dana', 'ACCEPTED'], ['eli', 'finn', 'ACCEPTED'],
  ['eli', 'avery', 'ACCEPTED'], ['finn', 'gia', 'ACCEPTED'], ['gia', 'hugo', 'ACCEPTED'],
  ['hugo', 'ivy', 'ACCEPTED'], ['ivy', 'jonah', 'ACCEPTED'], ['jonah', 'kira', 'ACCEPTED'],
  ['kira', 'avery', 'ACCEPTED'], ['leo', 'avery', 'PENDING'], ['gia', 'leo', 'DECLINED'],
]

const GROUPS: { slug: string; name: string; description: string; owner: U; members: U[]; privacy: 'PRIVATE' | 'PUBLIC' }[] = [
  { slug: 'demo-towers-3rd-floor', name: 'Towers 3rd Floor', description: 'Dorm floor group. Dares stay on the hallway.', owner: 'avery', members: ['blake', 'casey', 'dana'], privacy: 'PRIVATE' },
  { slug: 'demo-frisbee-club', name: 'Frisbee Club', description: 'Club crew. Friendly dares between practices.', owner: 'finn', members: ['eli', 'gia', 'jonah'], privacy: 'PUBLIC' },
  { slug: 'demo-library-night-owls', name: 'Library Night Owls', description: 'Study break dares.', owner: 'hugo', members: ['ivy', 'kira', 'gia'], privacy: 'PRIVATE' },
  { slug: 'demo-dining-hall-critics', name: 'Dining Hall Critics', description: 'Taste tests and cereal remixes.', owner: 'blake', members: ['gia', 'avery', 'leo'], privacy: 'PUBLIC' },
]

type AttemptKind = 'confirmed' | 'awaiting' | 'disputed' | 'processing'
type DareSpec = {
  key: string
  giver: U
  target?: U
  group?: string
  /** Template id from the template library, or `custom` text (the tests check both against the dare policy). */
  tpl?: string
  custom?: { title: string; description: string; category: DareCategory }
  /** pending: no response yet; accepted/declined: the target's private response; expired: past expiresAt; attempted: see attempts. */
  state: 'pending' | 'accepted' | 'declined' | 'expired' | 'attempted'
  attempts?: { u: U; kind: AttemptKind }[]
}

export const DARES: DareSpec[] = [
  { key: 'pending', giver: 'avery', target: 'blake', tpl: 'funny-sing-menu', state: 'pending' },
  { key: 'accepted', giver: 'blake', target: 'casey', tpl: 'fitness-wall-sit', state: 'accepted' },
  { key: 'declined', giver: 'casey', target: 'dana', tpl: 'food-cereal-mix', state: 'declined' },
  { key: 'completed', giver: 'dana', target: 'avery', tpl: 'skill-bottle-flip', state: 'attempted', attempts: [{ u: 'avery', kind: 'confirmed' }] },
  { key: 'expired', giver: 'eli', target: 'finn', tpl: 'creative-whiteboard', state: 'expired' },
  { key: 'awaiting', giver: 'finn', target: 'eli', tpl: 'skill-trick-shot', state: 'attempted', attempts: [{ u: 'eli', kind: 'awaiting' }] },
  { key: 'friends-1', giver: 'ivy', target: 'jonah', tpl: 'skill-juggle', state: 'attempted', attempts: [{ u: 'jonah', kind: 'confirmed' }] },
  { key: 'friends-2', giver: 'kira', target: 'avery', tpl: 'creative-theme-song', state: 'attempted', attempts: [{ u: 'avery', kind: 'confirmed' }] },
  { key: 'friends-3', giver: 'gia', target: 'hugo', tpl: 'food-dorm-gourmet', state: 'accepted' },
  {
    key: 'towers-hallway', giver: 'avery', group: 'demo-towers-3rd-floor', tpl: 'funny-slow-mo-walk', state: 'attempted',
    attempts: [{ u: 'blake', kind: 'confirmed' }, { u: 'casey', kind: 'awaiting' }, { u: 'dana', kind: 'disputed' }],
  },
  { key: 'frisbee-handshake', giver: 'finn', group: 'demo-frisbee-club', tpl: 'social-handshake', state: 'attempted', attempts: [{ u: 'eli', kind: 'confirmed' }, { u: 'jonah', kind: 'processing' }] },
  { key: 'library-plank', giver: 'hugo', group: 'demo-library-night-owls', tpl: 'fitness-plank-story', state: 'attempted', attempts: [{ u: 'ivy', kind: 'confirmed' }] },
  {
    key: 'critics-custom', giver: 'blake', group: 'demo-dining-hall-critics', state: 'attempted',
    custom: { title: 'Five-star review', description: 'Review the dining hall dessert like a food critic, in under 30 seconds.', category: 'FOOD' },
    attempts: [{ u: 'gia', kind: 'confirmed' }],
  },
  { key: 'frisbee-open', giver: 'eli', group: 'demo-frisbee-club', tpl: 'outdoors-golden-hour', state: 'pending' },
]

export interface SeedSummary {
  users: number
  groups: number
  dares: number
  attempts: number
  clips: number
}

const HOUR = 3_600_000
const DAY = 24 * HOUR

const ATTEMPT_STATUS = {
  confirmed: 'CONFIRMED',
  awaiting: 'PENDING_CONFIRMATION',
  disputed: 'DISPUTED',
  processing: 'PROCESSING',
} as const

/** Duration of videos/<uid>.mp4 under the local media root, or null when the file is missing or unreadable. */
async function localDuration(root: string, uid: string): Promise<number | null> {
  const buf = await readFile(path.join(root, 'videos', `${uid}.mp4`)).catch(() => null)
  return buf ? mp4DurationSec(buf) : null
}

/** Idempotent upsert of the whole demo world. Throws in production. */
export async function seedDemo(
  db: Db,
  opts: { password: string; now?: Date; env?: NodeJS.ProcessEnv; /** Local media root: real clip durations are read from files that seed:media put there. */ mediaRoot?: string },
): Promise<SeedSummary> {
  assertNotProduction(opts.env)
  const now = opts.now ?? new Date()
  await seedCampuses(db)
  const campus = await db.campus.findUniqueOrThrow({ where: { slug: 'uconn' } })
  const hash = await bcrypt.hash(opts.password, 10)

  const ids = new Map<string, string>()
  for (const u of USERS) {
    const data = {
      username: username(u.u),
      name: u.name,
      bio: u.bio,
      password: hash,
      campusId: campus.id,
      emailVerifiedAt: now,
      eduVerifiedAt: now,
      dateOfBirth: new Date('2004-01-15T00:00:00Z'),
      ageConfirmedAt: now,
      deletedAt: null,
    }
    const row = await db.user.upsert({ where: { email: email(u.u) }, create: { email: email(u.u), ...data }, update: data })
    ids.set(u.u, row.id)
  }
  const id = (u: string) => ids.get(u) as string

  for (const [a, b, status] of FRIENDS) {
    await db.friendship.upsert({
      where: { requesterId_addresseeId: { requesterId: id(a), addresseeId: id(b) } },
      create: { requesterId: id(a), addresseeId: id(b), status },
      update: { status },
    })
  }
  // A blocked user, so block handling shows up in friends lists and feeds.
  await db.block.upsert({
    where: { blockerId_blockedId: { blockerId: id('gia'), blockedId: id('leo') } },
    create: { blockerId: id('gia'), blockedId: id('leo') },
    update: {},
  })

  const groupIds = new Map<string, string>()
  for (const g of GROUPS) {
    const data = { name: g.name, description: g.description, privacy: g.privacy, campusId: campus.id, createdById: id(g.owner) }
    const row = await db.group.upsert({ where: { slug: g.slug }, create: { slug: g.slug, ...data }, update: data })
    groupIds.set(g.slug, row.id)
    const members = [{ u: g.owner, role: 'OWNER' as const }, ...g.members.map((u) => ({ u, role: 'MEMBER' as const }))]
    for (const m of members) {
      await db.groupMember.upsert({
        where: { groupId_userId: { groupId: row.id, userId: id(m.u) } },
        create: { groupId: row.id, userId: id(m.u), role: m.role, status: 'ACTIVE' },
        update: { role: m.role, status: 'ACTIVE' },
      })
    }
  }

  let attempts = 0
  let clips = 0
  for (const [i, d] of DARES.entries()) {
    const tpl = d.tpl ? findTemplate(d.tpl) : undefined
    const content = d.custom ?? tpl
    if (!content) throw new Error(`Unknown dare template for ${d.key}`)
    const dareId = `seed_dare_${d.key}`
    const createdAt = new Date(now.getTime() - (d.state === 'expired' ? 10 * DAY : (i % 6) * DAY + 3 * HOUR))
    const completed = d.target && d.attempts?.some((a) => a.kind === 'confirmed')
    const data = {
      giverId: id(d.giver),
      targetUserId: d.target ? id(d.target) : null,
      groupId: d.group ? (groupIds.get(d.group) as string) : null,
      templateId: tpl?.id ?? null,
      title: content.title,
      description: content.description,
      category: content.category,
      status: completed ? ('COMPLETED' as const) : ('OPEN' as const),
      expiresAt: d.state === 'expired' ? new Date(now.getTime() - 3 * DAY) : new Date(now.getTime() + 7 * DAY),
    }
    await db.dare.upsert({ where: { id: dareId }, create: { id: dareId, createdAt, ...data }, update: data })

    const responses: { u: U; response: 'ACCEPTED' | 'DECLINED' }[] = []
    if (d.state === 'accepted' && d.target) responses.push({ u: d.target, response: 'ACCEPTED' })
    if (d.state === 'declined' && d.target) responses.push({ u: d.target, response: 'DECLINED' })
    for (const a of d.attempts ?? []) responses.push({ u: a.u, response: 'ACCEPTED' })
    for (const r of responses) {
      await db.dareResponse.upsert({
        where: { dareId_userId: { dareId, userId: id(r.u) } },
        create: { dareId, userId: id(r.u), response: r.response, respondedAt: createdAt },
        update: { response: r.response },
      })
    }

    for (const [j, a] of (d.attempts ?? []).entries()) {
      const posted = a.kind !== 'processing'
      const postedAt = posted ? new Date(now.getTime() - (i * 5 + j + 1) * HOUR) : null
      const decided = a.kind === 'confirmed' || a.kind === 'disputed'
      const attemptData = {
        status: ATTEMPT_STATUS[a.kind],
        postedAt,
        decidedAt: decided && postedAt ? new Date(postedAt.getTime() + HOUR) : null,
        decisionReason: a.kind === 'disputed' ? 'NOT_THE_DARE' : null,
      }
      const attempt = await db.dareAttempt.upsert({
        where: { dareId_userId: { dareId, userId: id(a.u) } },
        create: { id: `seed_att_${d.key}_${a.u}`, dareId, userId: id(a.u), createdAt: postedAt ?? now, ...attemptData },
        update: attemptData,
      })
      attempts++
      const streamUid = `seed-stream-${d.key}-${a.u}`
      const clipData = {
        status: posted ? ('READY' as const) : ('PROCESSING' as const),
        uploadExpiresAt: new Date(now.getTime() + HOUR),
        // A real file from seed:media (local provider) gives the real duration; otherwise a believable made-up one.
        durationSec: posted ? ((opts.mediaRoot && (await localDuration(opts.mediaRoot, streamUid))) || 8 + ((i + j) % 4) * 6) : null,
        posterKey: posted ? `seed/posters/${d.key}-${a.u}.jpg` : null,
        pendingPosterKey: null,
        readyAt: postedAt,
      }
      await db.clip.upsert({
        where: { attemptId: attempt.id },
        // Fixture uid: FakeVideoProvider turns it into placeholder URLs; the local provider serves videos/<uid>.mp4.
        create: { attemptId: attempt.id, streamUid, ...clipData },
        update: clipData,
      })
      clips++
    }
  }

  return { users: USERS.length, groups: GROUPS.length, dares: DARES.length, attempts, clips }
}
