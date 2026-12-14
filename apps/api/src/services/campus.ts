import type { Campus } from '@prisma/client'
import type { Db } from '../lib/db.js'

export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@')
  return at > 0 ? email.slice(at + 1).toLowerCase() : null
}

/** A campus domain matches itself and its subdomains (engr.uconn.edu), never lookalikes (notuconn.edu). */
export async function findCampusByEmail(db: Db, email: string): Promise<Campus | null> {
  const domain = emailDomain(email)
  if (!domain) return null
  const campuses = await db.campus.findMany()
  return (
    campuses.find((c) =>
      c.emailDomains.some((d) => domain === d.toLowerCase() || domain.endsWith(`.${d.toLowerCase()}`)),
    ) ?? null
  )
}

/** Marks the user as campus-verified from an email whose ownership has just been proven. */
export async function applyVerifiedCampusEmail(db: Db, userId: string, email: string, now: Date): Promise<void> {
  const campus = await findCampusByEmail(db, email)
  if (!campus) return
  await db.user.updateMany({
    where: { id: userId, OR: [{ campusId: null }, { campusId: campus.id }] },
    data: { campusId: campus.id, eduVerifiedAt: now },
  })
}
