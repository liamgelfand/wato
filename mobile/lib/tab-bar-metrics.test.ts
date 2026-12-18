import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TAB_BAR_HEIGHT } from '../theme/layout'
import { indicatorRanges, routeSlot, tabBarInset } from './tab-bar-metrics'

test('routes skip the capture slot', () => {
  assert.deepEqual([0, 1, 2, 3].map(routeSlot), [0, 1, 3, 4])
})

test('tabBarInset adds the safe-area bottom to the bar height', () => {
  assert.equal(tabBarInset(0), TAB_BAR_HEIGHT)
  assert.equal(tabBarInset(34), TAB_BAR_HEIGHT + 34)
})

test('indicator is centered on each slot and jumps over capture', () => {
  const { inputRange, outputRange } = indicatorRanges(4, 500, 20)
  assert.deepEqual(inputRange, [0, 1, 2, 3])
  // slot width 100 -> centers 50, 150, 350, 450 minus half the indicator
  assert.deepEqual(outputRange, [40, 140, 340, 440])
})
