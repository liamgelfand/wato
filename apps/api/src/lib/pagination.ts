import type { PaginationQuery } from '@wato/contracts'
import { badRequest } from './errors.js'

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

/**
 * Keyset pagination over (timestamp desc, id desc). The cursor is `<epoch ms>.<id>`; it is opaque to clients.
 * Prisma's own cursor with a composite order returns nothing on the pg adapter, so this is explicit SQL-level keyset.
 */
export const encodeKeyset = (at: Date, id: string) => `${at.getTime()}.${id}`

export function keysetAfter<F extends string>(field: F, cursor: string | undefined) {
  if (!cursor) return {}
  const dot = cursor.indexOf('.')
  const ms = Number(cursor.slice(0, dot))
  const id = cursor.slice(dot + 1)
  if (dot < 1 || !Number.isFinite(ms) || !id) throw badRequest('INVALID_CURSOR', 'Invalid cursor')
  const at = new Date(ms)
  return { OR: [{ [field]: { lt: at } }, { [field]: at, id: { lt: id } }] }
}

export function toKeysetPage<T extends { id: string }, U>(rows: T[], limit: number, at: (row: T) => Date, map: (row: T) => U) {
  const items = rows.slice(0, limit)
  const last = items[items.length - 1]
  return { items: items.map(map), nextCursor: rows.length > limit && last ? encodeKeyset(at(last), last.id) : null }
}
