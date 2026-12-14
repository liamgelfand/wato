import type { Page } from '../api-v2/endpoints'

export type FeedStatus = 'loading' | 'ready' | 'refreshing' | 'loadingMore' | 'error'

export type FeedState<T> = {
  items: T[]
  cursor: string | null
  status: FeedStatus
  error: unknown
  /** True once at least one page has loaded; distinguishes "empty" from "not loaded". */
  loaded: boolean
}

export const initialFeed = <T>(): FeedState<T> => ({ items: [], cursor: null, status: 'loading', error: null, loaded: false })

export const hasMore = (s: FeedState<unknown>) => s.cursor !== null

/** Append a page, dropping items already shown (cursor races can repeat the boundary item). */
export function mergePage<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  const seen = new Set(existing.map((i) => i.id))
  const fresh: T[] = []
  for (const item of incoming) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    fresh.push(item)
  }
  return [...existing, ...fresh]
}

/** Load the next page when the viewer is within `threshold` items of the end. */
export function shouldLoadMore(s: FeedState<unknown>, activeIndex: number, threshold = 3) {
  return s.status === 'ready' && hasMore(s) && activeIndex >= s.items.length - threshold
}

/** Indices to keep mounted/preloaded around the active page. */
export function preloadWindow(activeIndex: number, length: number, ahead = 1, behind = 1) {
  const out: number[] = []
  for (let i = Math.max(0, activeIndex - behind); i <= Math.min(length - 1, activeIndex + ahead); i++) out.push(i)
  return out
}

type Listener = () => void

/**
 * Cursor-paginated feed with pull-to-refresh. Latest refresh wins: a slow earlier response never overwrites a newer
 * one, and a refresh discards any in-flight "load more" (its cursor belongs to the old list).
 */
export class FeedController<T extends { id: string }> {
  private state: FeedState<T> = initialFeed<T>()
  private listeners = new Set<Listener>()
  private generation = 0

  constructor(private fetchPage: (cursor?: string) => Promise<Page<T>>) {}

  subscribe = (l: Listener) => {
    this.listeners.add(l)
    return () => {
      this.listeners.delete(l)
    }
  }

  getState = () => this.state

  private set(patch: Partial<FeedState<T>>) {
    this.state = { ...this.state, ...patch }
    for (const l of [...this.listeners]) l()
  }

  /** First load, or a pull to refresh when items are already showing. */
  async refresh() {
    const mine = ++this.generation
    this.set({ status: this.state.loaded ? 'refreshing' : 'loading', error: null })
    try {
      const page = await this.fetchPage()
      if (mine !== this.generation) return
      this.set({ items: mergePage([], page.items), cursor: page.nextCursor, status: 'ready', loaded: true })
    } catch (error) {
      if (mine !== this.generation) return
      // Keep what is on screen on a failed refresh; the screen shows an inline retry.
      this.set({ status: this.state.loaded ? 'ready' : 'error', error })
    }
  }

  async loadMore() {
    const { cursor, status } = this.state
    if (!cursor || status !== 'ready') return
    const mine = this.generation
    this.set({ status: 'loadingMore' })
    try {
      const page = await this.fetchPage(cursor)
      if (mine !== this.generation) return
      this.set({ items: mergePage(this.state.items, page.items), cursor: page.nextCursor, status: 'ready' })
    } catch (error) {
      if (mine !== this.generation) return
      this.set({ status: 'ready', error })
    }
  }

  remove(id: string) {
    this.set({ items: this.state.items.filter((i) => i.id !== id) })
  }

  update(id: string, fn: (item: T) => T) {
    this.set({ items: this.state.items.map((i) => (i.id === id ? fn(i) : i)) })
  }
}
