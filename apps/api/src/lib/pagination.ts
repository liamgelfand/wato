import type { PaginationQuery } from '@wato/contracts'

/** Prisma args for keyset pagination by row id. Fetches one extra row to detect another page. */
export function pageArgs(q: PaginationQuery) {
  return { take: q.limit + 1, ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}) }
}

export function toPage<T extends { id: string }, U>(rows: T[], limit: number, map: (row: T) => U) {
  const items = rows.slice(0, limit)
  const last = items[items.length - 1]
  return {
    items: items.map(map),
    nextCursor: rows.length > limit && last ? last.id : null,
  }
}
