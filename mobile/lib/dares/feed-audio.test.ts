import assert from 'node:assert/strict'
import { test } from 'node:test'
import { feedAudio } from './feed-audio'

test('sound is on by default and the mute choice is remembered', () => {
  assert.equal(feedAudio.isMuted(), false)
  let calls = 0
  const off = feedAudio.subscribe(() => calls++)
  feedAudio.toggle()
  assert.equal(feedAudio.isMuted(), true)
  feedAudio.setMuted(true)
  assert.equal(calls, 1)
  feedAudio.toggle()
  assert.equal(feedAudio.isMuted(), false)
  assert.equal(calls, 2)
  off()
  feedAudio.toggle()
  assert.equal(calls, 2)
  feedAudio.setMuted(false)
})
