import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import type { DareCategory } from '@wato/contracts'
import type { Db } from '../lib/db.js'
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
  { u: 'dana', name: 'Dana Demo', bio: 'Demo account. Dance floor regular.' },
  { u: 'eli', name: 'Eli Demo', bio: 'Demo account. Whiteboard artist.' },
  { u: 'finn', name: 'Finn Demo', bio: 'Demo account. Frisbee club.' },
  { u: 'gia', name: 'Gia Demo', bio: 'Demo account. Cooks in a dorm kitchenette.' },
  { u: 'hugo', name: 'Hugo Demo', bio: 'Demo account. Library regular.' },
  { u: 'ivy', name: 'Ivy Demo', bio: 'Demo account. Golden hour chaser.' },
  { u: 'jonah', name: 'Jonah Demo', bio: 'Demo account. Keepie-uppie in progress.' },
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

/** [follower, followed]: demo users follow each other so follower/following lists and counts look populated. */
const FOLLOWS: [U, U][] = [
  ['avery', 'blake'], ['avery', 'casey'], ['avery', 'dana'], ['avery', 'kira'], ['avery', 'ivy'],
  ['blake', 'avery'], ['blake', 'casey'], ['blake', 'gia'], ['casey', 'avery'], ['casey', 'dana'],
  ['dana', 'avery'], ['dana', 'casey'], ['dana', 'eli'], ['eli', 'avery'], ['eli', 'finn'],
  ['finn', 'eli'], ['finn', 'avery'], ['gia', 'avery'], ['gia', 'hugo'], ['hugo', 'avery'],
  ['hugo', 'ivy'], ['ivy', 'avery'], ['ivy', 'jonah'], ['jonah', 'avery'], ['jonah', 'kira'],
  ['kira', 'avery'], ['kira', 'dana'], ['leo', 'avery'], ['leo', 'kira'],
]

const GROUPS: { slug: string; name: string; description: string; owner: U; members: U[]; privacy: 'PRIVATE' | 'PUBLIC' }[] = [
  { slug: 'demo-towers-3rd-floor', name: 'Towers 3rd Floor', description: 'Dorm floor group. Challenges stay on the hallway.', owner: 'avery', members: ['blake', 'casey', 'dana'], privacy: 'PRIVATE' },
  { slug: 'demo-frisbee-club', name: 'Frisbee Club', description: 'Club crew. Friendly dares between practices.', owner: 'finn', members: ['eli', 'gia', 'jonah'], privacy: 'PUBLIC' },
  { slug: 'demo-library-night-owls', name: 'Library Night Owls', description: 'Study break dares.', owner: 'hugo', members: ['ivy', 'kira', 'gia'], privacy: 'PRIVATE' },
  { slug: 'demo-dining-hall-critics', name: 'Dining Hall Critics', description: 'Taste tests and cereal remixes.', owner: 'blake', members: ['gia', 'avery', 'leo'], privacy: 'PUBLIC' },
]

type AttemptKind = 'posted' | 'removed' | 'processing'
type DareSpec = {
  key: string
  giver: U
  /** Optional invite (a friend or a group); never limits who can attempt. */
  target?: U
  group?: string
  custom: { title: string; description: string; category: DareCategory }
  /** pending: no response yet; accepted/declined: the invitee's private response; expired: past expiresAt; attempted: see attempts. */
  state: 'pending' | 'accepted' | 'declined' | 'expired' | 'attempted'
  attempts?: { u: U; kind: AttemptKind }[]
}

/**
 * Written around the clips in media-manifest.json (stock, plus AI-generated drop-ins in demo-clips/): each dare with a clip describes only what that clip shows. bottle-flip is first so its posted attempt is the newest in the feed, and it has five attempts to rank in trending.
 * The dares without clips (pending, accepted, declined, expired) are free to be anything funny. Challenges with no
 * invite are open to everyone; invited ones are open too, the invite only notifies. Several have more than one attempt.
 */
export const DARES: DareSpec[] = [
  { key: 'pending', giver: 'avery', target: 'blake', state: 'pending', custom: { title: 'Post-exam victory lap', description: 'Do a full victory lap around the quad after your last exam. Arms up, no explanations.', category: 'FUNNY' } },
  { key: 'accepted', giver: 'blake', target: 'casey', state: 'accepted', custom: { title: 'Wall sit weather report', description: 'Hold a wall sit while giving a dramatic weather report. Sunny with a chance of shaking legs.', category: 'FITNESS' } },
  { key: 'declined', giver: 'casey', target: 'dana', state: 'declined', custom: { title: 'Dessert for the table', description: 'Order the whole table dessert and rate every bite like a Michelin critic.', category: 'FOOD' } },
  { key: 'expired', giver: 'eli', target: 'finn', state: 'expired', custom: { title: 'Whiteboard portrait', description: 'Draw our RA on the common room whiteboard in 20 seconds. Flattering is optional.', category: 'CREATIVE' } },
  {
    key: 'bottle-flip', giver: 'dana', state: 'attempted',
    attempts: [{ u: 'finn', kind: 'posted' }, { u: 'avery', kind: 'posted' }, { u: 'casey', kind: 'posted' }, { u: 'gia', kind: 'posted' }, { u: 'ivy', kind: 'posted' }],
    custom: { title: 'Land a bottle flip on a rooftop ledge', description: 'Flip a water bottle and land it upright on a rooftop ledge, ideally at sunset. Hoodie optional, nerves of steel required.', category: 'SKILL' },
  },
  {
    key: 'hoop', giver: 'dana', target: 'avery', state: 'attempted', attempts: [{ u: 'avery', kind: 'posted' }],
    custom: { title: 'Nothing but net', description: 'Sink a shot clean through the net, no rim, no backboard. Bonus points for filming it from under the hoop.', category: 'SKILL' },
  },
  {
    key: 'friends-1', giver: 'ivy', target: 'jonah', state: 'attempted', attempts: [{ u: 'jonah', kind: 'posted' }],
    custom: { title: 'Juggle a ball 10 times', description: 'Keep a soccer ball off the ground for 10 touches in a row. Feet, knees, whatever works, but it has to look effortless.', category: 'SKILL' },
  },
  {
    key: 'friends-2', giver: 'kira', target: 'avery', state: 'attempted', attempts: [{ u: 'avery', kind: 'posted' }],
    custom: { title: 'Karaoke verse, any mic', description: 'Sing a karaoke verse into a mic, or anything that looks like one. Close-up, full commitment, no laughing.', category: 'CREATIVE' },
  },
  { key: 'friends-3', giver: 'gia', target: 'hugo', state: 'accepted', custom: { title: 'Instant ramen, five stars', description: 'Upgrade instant ramen with whatever the dorm kitchenette has. Plate it like a fancy restaurant.', category: 'FOOD' } },
  {
    key: 'towers-hallway', giver: 'avery', group: 'demo-towers-3rd-floor', state: 'attempted',
    attempts: [{ u: 'blake', kind: 'posted' }, { u: 'casey', kind: 'posted' }, { u: 'dana', kind: 'removed' }],
    custom: { title: 'Main character walk', description: 'Walk through the longest hallway or most unexpected space you can find like it is the opening scene of your movie. Props welcome: suitcase, hard hat, vest. Most dramatic walk wins the group chat.', category: 'FUNNY' },
  },
  {
    key: 'frisbee-handshake', giver: 'finn', group: 'demo-frisbee-club', state: 'attempted', attempts: [{ u: 'eli', kind: 'posted' }, { u: 'jonah', kind: 'processing' }],
    custom: { title: 'Cafe laugh-off', description: 'Meet a friend at a cafe, then swap your funniest story with a laptop open between you. Real laughs only, loser buys the coffee.', category: 'SOCIAL' },
  },
  {
    key: 'library-plank', giver: 'hugo', group: 'demo-library-night-owls', state: 'attempted', attempts: [{ u: 'ivy', kind: 'posted' }],
    custom: { title: 'Plank for a full song while you study', description: 'Hold a plank on a mat next to your laptop for one whole song while you keep studying. Shaking is allowed, quitting is not.', category: 'FITNESS' },
  },
  {
    key: 'critics-custom', giver: 'blake', group: 'demo-dining-hall-critics', state: 'attempted', attempts: [{ u: 'gia', kind: 'posted' }],
    custom: { title: 'Savor the spoonful', description: 'Take one spoonful of dessert, close your eyes, and savor it like a Michelin critic. Dramatic pause required.', category: 'FOOD' },
  },
  { key: 'frisbee-open', giver: 'eli', group: 'demo-frisbee-club', state: 'pending', custom: { title: 'Sunset frisbee toss', description: 'Catch a frisbee at golden hour and post the best throw of the week.', category: 'OUTDOORS' } },
  { key: 'trend-lipsync', giver: 'kira', state: 'attempted', attempts: [{ u: 'dana', kind: 'posted' }, { u: 'avery', kind: 'posted' }, { u: 'blake', kind: 'posted' }, { u: 'gia', kind: 'posted' }, { u: 'leo', kind: 'posted' }], custom: { title: 'Dining hall lip sync', description: 'Lip sync the most dramatic chorus you know while holding eye contact with your soup.', category: 'FUNNY' } },
  { key: 'trend-sock', giver: 'hugo', state: 'attempted', attempts: [{ u: 'avery', kind: 'posted' }, { u: 'casey', kind: 'posted' }, { u: 'jonah', kind: 'posted' }, { u: 'ivy', kind: 'posted' }, { u: 'dana', kind: 'posted' }], custom: { title: 'One-take sock toss', description: 'Land a rolled-up sock in a laundry basket across the room in one take, then celebrate like you won the title.', category: 'SKILL' } },
  { key: 'trend-tour', giver: 'finn', state: 'attempted', attempts: [{ u: 'avery', kind: 'posted' }, { u: 'eli', kind: 'posted' }, { u: 'kira', kind: 'posted' }, { u: 'hugo', kind: 'posted' }, { u: 'finn', kind: 'posted' }], custom: { title: 'Hallway landmark tour', description: 'Give a 30-second tour of your dorm hallway like it is a national landmark. Full tour guide voice.', category: 'CREATIVE' } },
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
  posted: 'POSTED',
  removed: 'REMOVED',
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
  for (const [a, b] of FOLLOWS) {
    await db.follow.upsert({
      where: { followerId_followingId: { followerId: id(a), followingId: id(b) } },
      create: { followerId: id(a), followingId: id(b) },
      update: {},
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
    const content = d.custom
    const dareId = `seed_dare_${d.key}`
    const createdAt = new Date(now.getTime() - (d.state === 'expired' ? 10 * DAY : (i % 6) * DAY + 3 * HOUR))
    const data = {
      giverId: id(d.giver),
      targetUserId: d.target ? id(d.target) : null,
      groupId: d.group ? (groupIds.get(d.group) as string) : null,
      templateId: null,
      title: content.title,
      description: content.description,
      category: content.category,
      status: 'OPEN' as const,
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
      const decided = a.kind === 'removed'
      const attemptData = {
        status: ATTEMPT_STATUS[a.kind],
        postedAt,
        decidedAt: decided && postedAt ? new Date(postedAt.getTime() + HOUR) : null,
        decisionReason: a.kind === 'removed' ? 'JURY' : null,
        matchLabel: a.kind === 'posted' && j === 0 ? ('MATCHES' as const) : null,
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
