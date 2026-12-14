import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ApiError } from '../api-v2/errors'
import { FeedController, mergePage, preloadWindow, shouldLoadMore, initialFeed } from './feed-state'

type Item = { id: string; n?: number }
const page = (ids: string[], nextCursor: string | null) => ({ items: ids.map((id) => ({ id })), nextCursor })

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

describe('feed controller', () => {
  it('loads the first page, then paginates by cursor', async () => {
    const cursors: Array<string | undefined> = []
    const pages = { first: page(['a', 'b'], 'b'), b: page(['c'], null) }
    const feed = new FeedController<Item>(async (cursor) => {
      cursors.push(cursor)
      return cursor ? pages.b : pages.first
    })
    assert.equal(feed.getState().status, 'loading')
    await feed.refresh()
    assert.deepEqual(feed.getState().items.map((i) => i.id), ['a', 'b'])
    assert.equal(feed.getState().status, 'ready')
    await feed.loadMore()
    assert.deepEqual(feed.getState().items.map((i) => i.id), ['a', 'b', 'c'])
    assert.equal(feed.getState().cursor, null)
    await feed.loadMore()
    assert.deepEqual(cursors, [undefined, 'b'], 'no request once the cursor is exhausted')
  })

  it('drops items repeated across a page boundary', async () => {
    const feed = new FeedController<Item>(async (cursor) => (cursor ? page(['b', 'c'], null) : page(['a', 'b'], 'b')))
    await feed.refresh()
    await feed.loadMore()
    assert.deepEqual(feed.getState().items.map((i) => i.id), ['a', 'b', 'c'])
  })

  it('does not start a second load more while one is in flight', async () => {
    const d = deferred<ReturnType<typeof page>>()
    let calls = 0
    const feed = new FeedController<Item>(async (cursor) => {
      calls++
      return cursor ? d.promise : page(['a'], 'a')
    })
    await feed.refresh()
    const first = feed.loadMore()
    assert.equal(feed.getState().status, 'loadingMore')
    await feed.loadMore()
    assert.equal(calls, 2)
    d.resolve(page(['b'], null))
    await first
    assert.deepEqual(feed.getState().items.map((i) => i.id), ['a', 'b'])
  })

  it('pull to refresh replaces items and keeps them visible while loading', async () => {
    let version = 0
    const d = deferred<ReturnType<typeof page>>()
    const feed = new FeedController<Item>(async () => (version++ === 0 ? page(['a'], null) : d.promise))
    await feed.refresh()
    const refreshing = feed.refresh()
    assert.equal(feed.getState().status, 'refreshing')
    assert.equal(feed.getState().items.length, 1)
    d.resolve(page(['x', 'y'], null))
    await refreshing
    assert.deepEqual(feed.getState().items.map((i) => i.id), ['x', 'y'])
  })

  it('a refresh discards an in-flight load more', async () => {
    const slow = deferred<ReturnType<typeof page>>()
    let n = 0
    const feed = new FeedController<Item>(async (cursor) => {
      if (cursor) return slow.promise
      return n++ === 0 ? page(['a'], 'a') : page(['fresh'], null)
    })
    await feed.refresh()
    const more = feed.loadMore()
    await feed.refresh()
    slow.resolve(page(['stale'], 'z'))
    await more
    assert.deepEqual(feed.getState().items.map((i) => i.id), ['fresh'])
    assert.equal(feed.getState().cursor, null)
    assert.equal(feed.getState().status, 'ready')
  })

  it('a slow older refresh never overwrites a newer one', async () => {
    const slow = deferred<ReturnType<typeof page>>()
    let n = 0
    const feed = new FeedController<Item>(async () => (n++ === 0 ? slow.promise : page(['new'], null)))
    const older = feed.refresh()
    await feed.refresh()
    slow.resolve(page(['old'], null))
    await older
    assert.deepEqual(feed.getState().items.map((i) => i.id), ['new'])
  })

  it('first-load failure is an error state; refresh failure keeps the list', async () => {
    let fail = true
    const err = new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'offline' })
    const feed = new FeedController<Item>(async () => {
      if (fail) throw err
      return page(['a'], null)
    })
    await feed.refresh()
    assert.equal(feed.getState().status, 'error')
    fail = false
    await feed.refresh()
    assert.equal(feed.getState().status, 'ready')
    fail = true
    await feed.refresh()
    assert.equal(feed.getState().status, 'ready')
    assert.equal(feed.getState().error, err)
    assert.equal(feed.getState().items.length, 1)
  })

  it('load more failure leaves the list and cursor so it can be retried', async () => {
    let fail = true
    const feed = new FeedController<Item>(async (cursor) => {
      if (!cursor) return page(['a'], 'a')
      if (fail) throw new Error('boom')
      return page(['b'], null)
    })
    await feed.refresh()
    await feed.loadMore()
    assert.equal(feed.getState().status, 'ready')
    assert.equal(feed.getState().cursor, 'a')
    fail = false
    await feed.loadMore()
    assert.equal(feed.getState().items.length, 2)
  })

  it('removes and updates items and notifies subscribers', async () => {
    const feed = new FeedController<Item>(async () => page(['a', 'b'], null))
    let notified = 0
    feed.subscribe(() => notified++)
    await feed.refresh()
    feed.update('a', (i) => ({ ...i, n: 1 }))
    feed.remove('b')
    assert.deepEqual(feed.getState().items, [{ id: 'a', n: 1 }])
    assert.ok(notified >= 4)
  })
})

describe('feed helpers', () => {
  it('mergePage dedupes inside a page too', () => {
    assert.deepEqual(mergePage([{ id: 'a' }], [{ id: 'a' }, { id: 'b' }, { id: 'b' }]).map((i) => i.id), ['a', 'b'])
  })

  it('shouldLoadMore near the end only when ready and more exists', () => {
    const base = { ...initialFeed<Item>(), status: 'ready' as const, cursor: 'c', items: Array.from({ length: 10 }, (_, i) => ({ id: String(i) })) }
    assert.equal(shouldLoadMore(base, 6), false)
    assert.equal(shouldLoadMore(base, 7), true)
    assert.equal(shouldLoadMore({ ...base, cursor: null }, 9), false)
    assert.equal(shouldLoadMore({ ...base, status: 'loadingMore' }, 9), false)
  })

  it('preloadWindow covers the neighbours and stays in bounds', () => {
    assert.deepEqual(preloadWindow(0, 5), [0, 1])
    assert.deepEqual(preloadWindow(2, 5), [1, 2, 3])
    assert.deepEqual(preloadWindow(4, 5), [3, 4])
    assert.deepEqual(preloadWindow(0, 0), [])
  })
})
