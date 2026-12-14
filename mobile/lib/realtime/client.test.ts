import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RealtimeServerEvent } from '@wato/contracts'
import { RealtimeClient, realtimeUrl } from './client'

class FakeSocket {
  static last: FakeSocket
  readyState = 1
  sent: unknown[] = []
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly url: string) {
    FakeSocket.last = this
  }
  send(data: string) {
    this.sent.push(JSON.parse(data))
  }
  close() {
    this.readyState = 3
  }
  receive(event: RealtimeServerEvent) {
    this.onmessage?.({ data: JSON.stringify(event) })
  }
}

const tokens = { getAccessToken: () => 'tok', refresh: async () => 'tok2' }
const tick = () => new Promise((r) => setTimeout(r, 5))
const make = () => new RealtimeClient('ws://x/realtime', tokens, (u) => new FakeSocket(u) as unknown as WebSocket)

test('realtimeUrl swaps the scheme and appends the path', () => {
  assert.equal(realtimeUrl('http://localhost:4000/'), 'ws://localhost:4000/realtime')
  assert.equal(realtimeUrl('https://api.wato.app'), 'wss://api.wato.app/realtime')
})

test('authenticates with the first message, never the URL, then subscribes watched clips', async () => {
  const client = make()
  const seen: string[] = []
  const stopWatching = client.watchClip('clip1')
  const stop = client.listen((e) => seen.push(e.type))
  await tick()
  const ws = FakeSocket.last
  assert.equal(ws.url, 'ws://x/realtime')
  ws.onopen?.()
  assert.deepEqual(ws.sent, [{ type: 'auth', token: 'tok' }])
  ws.receive({ type: 'ready' })
  assert.deepEqual(ws.sent[1], { type: 'subscribe', attemptId: 'clip1' })
  assert.deepEqual(seen, ['ready'])
  stopWatching()
  assert.deepEqual(ws.sent[2], { type: 'unsubscribe', attemptId: 'clip1' })
  stop()
  assert.equal(ws.readyState, 3)
})

test('ignores malformed events', async () => {
  const client = make()
  const seen: string[] = []
  const stop = client.listen((e) => seen.push(e.type))
  await tick()
  FakeSocket.last.onmessage?.({ data: 'not json' })
  FakeSocket.last.onmessage?.({ data: JSON.stringify({ type: 'bogus' }) })
  assert.deepEqual(seen, [])
  stop()
})
