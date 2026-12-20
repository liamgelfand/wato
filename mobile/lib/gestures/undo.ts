/**
 * Deferred-commit undo: the UI applies an action optimistically, the real (server) call runs only after the
 * undo window closes. Undo inside the window cancels the call and restores the UI; anything else commits.
 */
export const UNDO_WINDOW_MS = 4500

export type UndoHandle = { undo: () => boolean; flush: () => void }

type Timers = {
  set: (fn: () => void, ms: number) => unknown
  clear: (id: unknown) => void
}

const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id as never) }

export function scheduleUndoable(
  commit: () => void | Promise<void>,
  restore: () => void,
  windowMs: number = UNDO_WINDOW_MS,
  timers: Timers = realTimers,
): UndoHandle {
  let settled = false
  const id = timers.set(() => {
    if (settled) return
    settled = true
    void commit()
  }, windowMs)
  return {
    /** Returns true when the undo took effect (false if it already committed). */
    undo() {
      if (settled) return false
      settled = true
      timers.clear(id)
      restore()
      return true
    },
    /** Commit now (e.g. on unmount, so a pending action is never lost). */
    flush() {
      if (settled) return
      settled = true
      timers.clear(id)
      void commit()
    },
  }
}
