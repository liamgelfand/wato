import { useCallback, useEffect, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import type { Page } from '../lib/api-v2/endpoints'

type Resource<T> = {
  data: T | undefined
  error: unknown
  loading: boolean
  reload: () => Promise<void>
  setData: (updater: (prev: T | undefined) => T | undefined) => void
}

/** Loads on mount and whenever `deps` change; the latest call wins. */
export function useResource<T>(load: () => Promise<T>, deps: unknown[]): Resource<T> {
  const [data, setDataState] = useState<T | undefined>(undefined)
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)
  const ticket = useRef(0)

  const run = useCallback(async () => {
    const mine = ++ticket.current
    setLoading(true)
    try {
      const next = await load()
      if (mine !== ticket.current) return
      setDataState(next)
      setError(null)
    } catch (e) {
      if (mine === ticket.current) setError(e)
    } finally {
      if (mine === ticket.current) setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  useEffect(() => {
    void run()
    return () => {
      ticket.current++
    }
  }, [run])

  return { data, error, loading, reload: run, setData: (fn) => setDataState((prev) => fn(prev)) }
}

type Paged<T> = {
  items: T[]
  error: unknown
  loading: boolean
  loadingMore: boolean
  hasMore: boolean
  loadMore: () => Promise<void>
  reload: () => Promise<void>
  setItems: (updater: (prev: T[]) => T[]) => void
}

/** Cursor pagination over `{ items, nextCursor }` pages. */
export function usePaged<T>(fetchPage: (cursor?: string) => Promise<Page<T>>, deps: unknown[]): Paged<T> {
  const [items, setItems] = useState<T[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const ticket = useRef(0)

  const reload = useCallback(async () => {
    const mine = ++ticket.current
    setLoading(true)
    try {
      const page = await fetchPage()
      if (mine !== ticket.current) return
      setItems(page.items)
      setCursor(page.nextCursor)
      setError(null)
    } catch (e) {
      if (mine === ticket.current) setError(e)
    } finally {
      if (mine === ticket.current) setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  useEffect(() => {
    void reload()
    return () => {
      ticket.current++
    }
  }, [reload])

  const loadMore = useCallback(async () => {
    if (!cursor || loadingMore || loading) return
    const mine = ticket.current
    setLoadingMore(true)
    try {
      const page = await fetchPage(cursor)
      if (mine !== ticket.current) return
      setItems((prev) => [...prev, ...page.items])
      setCursor(page.nextCursor)
    } catch (e) {
      if (mine === ticket.current) setError(e)
    } finally {
      setLoadingMore(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, loadingMore, loading, ...deps])

  return { items, error, loading, loadingMore, hasMore: !!cursor, loadMore, reload, setItems: (fn) => setItems(fn) }
}

/** Re-runs `reload` when the screen regains focus (not on first mount, where the hook already loads). */
export function useReloadOnFocus(reload: () => Promise<void>) {
  const first = useRef(true)
  const latest = useRef(reload)
  latest.current = reload
  useFocusEffect(
    useCallback(() => {
      if (first.current) {
        first.current = false
        return
      }
      void latest.current()
    }, []),
  )
}
