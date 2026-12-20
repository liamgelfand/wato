import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TAB_BAR_GAP, TAB_BAR_HEIGHT } from '../theme/layout'
import { indicatorRanges, pillWidth, routeSlot, tabBarInset } from './tab-bar-metrics'

test('routes skip the capture slot', () => {
  assert.deepEqual([0, 1, 2, 3].map(routeSlot), [0, 1, 3, 4])
})

test('tabBarInset adds the safe-area bottom to the bar height', () => {
  assert.equal(tabBarInset(0), TAB_BAR_HEIGHT + TAB_BAR_GAP)
  assert.equal(tabBarInset(34), TAB_BAR_HEIGHT + TAB_BAR_GAP + 34)
})

test('indicator is centered on each slot and jumps over capture', () => {
  const { inputRange, outputRange } = indicatorRanges(4, 500, 20)
  assert.deepEqual(inputRange, [0, 1, 2, 3])
  // slot width 100 -> centers 50, 150, 350, 450 minus half the indicator
  assert.deepEqual(outputRange, [40, 140, 340, 440])
})

test('pill is inset from the edges and capped on wide screens', () => {
  assert.equal(pillWidth(390), 310)
  assert.equal(pillWidth(1000), 320)
  assert.equal(pillWidth(50), 0)
})
