import assert from 'node:assert/strict'
import { test } from 'node:test'
import { holdEnd, holdStart, initialGestureState, isPlaying, progressFraction, setPaused, tap } from './clip-gestures'

test('a single tap pauses immediately and a second tap resumes', () => {
  const a = tap(initialGestureState, 1000, 10, 10)
  assert.equal(a.state.paused, true)
  assert.equal(a.effects.flash, 'pause')
  assert.equal(a.effects.like, undefined)
  const b = tap(a.state, 2000, 10, 10)
  assert.equal(b.state.paused, false)
  assert.equal(b.effects.flash, 'play')
})

test('a double tap un-pauses and likes at the second tap point', () => {
  const a = tap(initialGestureState, 1000, 100, 200)
  const b = tap(a.state, 1200, 110, 205)
  assert.equal(b.state.paused, false)
  assert.deepEqual(b.effects, { like: { x: 110, y: 205 } })
})

test('double tap on a paused clip leaves it paused', () => {
  const paused = tap(initialGestureState, 0, 0, 0).state
  const a = tap(paused, 5000, 50, 50)
  assert.equal(a.state.paused, false)
  const b = tap(a.state, 5100, 50, 50)
  assert.equal(b.state.paused, true)
  assert.ok(b.effects.like)
})

test('taps too slow or too far apart are separate taps', () => {
  const a = tap(initialGestureState, 0, 0, 0)
  assert.equal(tap(a.state, 400, 0, 0).effects.like, undefined)
  assert.equal(tap(a.state, 100, 200, 0).effects.like, undefined)
})

test('rapid taps keep liking without flipping pause', () => {
  const a = tap(initialGestureState, 0, 0, 0)
  const b = tap(a.state, 100, 0, 0)
  const c = tap(b.state, 200, 0, 0)
  assert.ok(c.effects.like)
  assert.equal(c.state.paused, false)
})

test('hold pauses while held and resumes on release', () => {
  const h = holdStart(initialGestureState)
  assert.equal(isPlaying(h.state), false)
  const r = holdEnd(h.state)
  assert.equal(isPlaying(r.state), true)
})

test('setPaused and progress helper', () => {
  assert.equal(setPaused(initialGestureState, true).state.paused, true)
  assert.equal(progressFraction(5, 10), 0.5)
  assert.equal(progressFraction(5, 0), 0)
  assert.equal(progressFraction(20, 10), 1)
  assert.equal(progressFraction(1, NaN), 0)
})
