import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { commitDistance, dampedOffset, isArmed, resolveSwipe } from './swipe'
import { scheduleUndoable } from './undo'

const both = { start: true, end: true }

describe('resolveSwipe', () => {
  it('commits past the distance threshold in the dragged direction', () => {
    assert.equal(resolveSwipe(130, 0, 360, both), 'start')
    assert.equal(resolveSwipe(-130, 0, 360, both), 'end')
  })
  it('ignores short, slow drags', () => {
    assert.equal(resolveSwipe(60, 100, 360, both), null)
    assert.equal(resolveSwipe(0, 0, 360, both), null)
  })
  it('commits on a fast flick in the same direction only', () => {
    assert.equal(resolveSwipe(50, 1200, 360, both), 'start')
    assert.equal(resolveSwipe(50, -1200, 360, both), null)
  })
  it('does not commit twitches under the minimum distance', () => {
    assert.equal(resolveSwipe(10, 3000, 360, both), null)
  })
  it('respects disabled sides', () => {
    assert.equal(resolveSwipe(200, 0, 360, { start: false, end: true }), null)
    assert.equal(resolveSwipe(-200, 0, 360, { start: false, end: true }), 'end')
  })
})

describe('offset helpers', () => {
  it('follows the finger 1:1 below the threshold and damps beyond it', () => {
    const limit = commitDistance(360)
    assert.equal(dampedOffset(limit - 5, 360), limit - 5)
    assert.ok(dampedOffset(limit + 100, 360) < limit + 100)
    assert.ok(dampedOffset(-(limit + 100), 360) > -(limit + 100))
  })
  it('arms exactly at the threshold', () => {
    const limit = commitDistance(360)
    assert.equal(isArmed(limit - 1, 360), false)
    assert.equal(isArmed(-limit, 360), true)
  })
})

function fakeTimers() {
  const pending = new Map<number, () => void>()
  let n = 0
  return {
    timers: {
      set: (fn: () => void) => {
        pending.set(++n, fn)
        return n
      },
      clear: (id: unknown) => void pending.delete(id as number),
    },
    fire: () => [...pending.values()].forEach((f) => f()),
  }
}

describe('scheduleUndoable', () => {
  it('commits when the window closes', () => {
    const t = fakeTimers()
    let committed = 0
    let restored = 0
    const h = scheduleUndoable(() => void committed++, () => void restored++, 1000, t.timers)
    t.fire()
    assert.deepEqual([committed, restored], [1, 0])
    assert.equal(h.undo(), false)
  })
  it('undo cancels the commit and restores', () => {
    const t = fakeTimers()
    let committed = 0
    let restored = 0
    const h = scheduleUndoable(() => void committed++, () => void restored++, 1000, t.timers)
    assert.equal(h.undo(), true)
    t.fire()
    assert.deepEqual([committed, restored], [0, 1])
  })
  it('flush commits once and blocks a later undo', () => {
    const t = fakeTimers()
    let committed = 0
    const h = scheduleUndoable(() => void committed++, () => {}, 1000, t.timers)
    h.flush()
    h.flush()
    t.fire()
    assert.equal(committed, 1)
    assert.equal(h.undo(), false)
  })
})
