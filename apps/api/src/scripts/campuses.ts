import type { Db } from '../lib/db.js'

export const CAMPUSES = [
  { slug: 'uconn', name: 'University of Connecticut', country: 'US', emailDomains: ['uconn.edu'] },
  { slug: 'mcgill', name: 'McGill University', country: 'CA', emailDomains: ['mail.mcgill.ca', 'mcgill.ca'] },
] as const

/** Idempotent: safe to run on every deploy. Only touches campuses by slug. */
export async function seedCampuses(db: Db): Promise<void> {
  for (const c of CAMPUSES) {
    await db.campus.upsert({
      where: { slug: c.slug },
      create: { slug: c.slug, name: c.name, country: c.country, emailDomains: [...c.emailDomains] },
      update: { name: c.name, country: c.country, emailDomains: [...c.emailDomains] },
    })
  }
}
