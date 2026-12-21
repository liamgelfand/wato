import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Attempt, CreatedAttempt } from '../api-v2/endpoints'
import { ApiError } from '../api-v2/errors'
import { UploadQueue, backoffMs, isRetryable, type UploadDeps, type UploadJob } from './upload-queue'

const user = { id: 'u1', username: 'ada', displayName: 'Ada', avatarUrl: null }

function attempt(clipStatus: Attempt['clip']['status'], status: Attempt['status'] = 'PROCESSING'): Attempt {
  return {
    id: 'att_1',
    dare: { id: 'dare_1', title: 'Dare', category: 'FUNNY', giver: user, groupId: null },
    user,
    status,
    clip: { status: clipStatus, durationSec: null, playback: null, failureCode: null },
    matchesChallenge: false,
    postedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  }
}

const created = (n: number): CreatedAttempt => ({
  attempt: { ...attempt('AWAITING_UPLOAD', 'UPLOADING'), id: `att_${n}` },
  upload: {
    video: { method: 'POST', url: `https://upload.example/slot-${n}`, headers: {}, expiresAt: '2026-01-01T00:30:00.000Z' },
    poster: null,
    maxDurationSeconds: 30,
  },
})

type Overrides = Partial<UploadDeps>

function harness(over: Overrides = {}) {
  const calls: string[] = []
  const sleeps: number[] = []
  let saved: UploadJob[] = []
  let n = 0
  const deps: UploadDeps = {
    startAttempt: async () => {
      calls.push('start')
      return created(++n)
    },
    uploadVideo: async (_t, _u, progress) => {
      calls.push('upload')
      progress(0.5)
      progress(1)
    },
    markUploaded: async () => {
      calls.push('uploaded')
      return attempt('PROCESSING')
    },
    getAttempt: async () => {
      calls.push('poll')
      return attempt('READY', 'POSTED')
    },
    sleep: async (ms) => {
      sleeps.push(ms)
    },
    now: () => 1000,
    store: {
      load: async () => saved,
      save: async (jobs) => {
        saved = jobs
      },
    },
    discardFile: async () => {
      calls.push('discard')
    },
    ...over,
  }
  const queue = new UploadQueue(deps, { baseDelayMs: 100, pollMs: 10, maxPolls: 3, maxRetries: 2 })
  return { queue, calls, sleeps, saved: () => saved, setSaved: (j: UploadJob[]) => (saved = j) }
}

const net = () => new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'offline' })

describe('upload queue', () => {
  it('runs start -> upload -> uploaded -> poll and finishes', async () => {
    const h = harness()
    const job = h.queue.enqueue('dare_1', 'file:///clip.mp4')
    await h.queue.idle()
    assert.deepEqual(h.calls, ['start', 'upload', 'uploaded', 'poll', 'discard'])
    assert.equal(h.queue.getJobs().find((j) => j.id === job.id)?.phase, 'done')
    assert.deepEqual(h.saved(), [], 'finished jobs are not persisted')
  })

  it('reports upload progress to subscribers', async () => {
    const seen: number[] = []
    const h = harness()
    h.queue.subscribe(() => seen.push(h.queue.getJobs()[0].progress))
    h.queue.enqueue('dare_1', 'file:///clip.mp4')
    await h.queue.idle()
    assert.ok(seen.includes(0.5))
    assert.equal(h.queue.getJobs()[0].progress, 1)
  })

  it('retries a flaky upload with exponential backoff on a fresh attempt', async () => {
    let tries = 0
    const h = harness({
      uploadVideo: async () => {
        if (++tries < 3) throw net()
      },
    })
    h.queue.enqueue('dare_1', 'file:///clip.mp4')
    await h.queue.idle()
    assert.equal(h.queue.getJobs()[0].phase, 'done')
    assert.equal(h.calls.filter((c) => c === 'start').length, 3, 'single-use slots: each retry starts a new attempt')
    assert.deepEqual(h.sleeps.slice(0, 2), [100, 200])
  })

  it('fails after the retry budget and can be retried by hand', async () => {
    let healthy = false
    const h = harness({
      uploadVideo: async () => {
        if (!healthy) throw net()
      },
    })
    h.queue.enqueue('dare_1', 'file:///clip.mp4')
    await h.queue.idle()
    const failed = h.queue.getJobs()[0]
    assert.equal(failed.phase, 'failed')
    assert.equal(failed.fatal, false)
    assert.equal(failed.retries, 2)
    assert.equal(h.saved().length, 1, 'failed jobs stay persisted so the clip is not lost')

    healthy = true
    h.queue.retry(failed.id)
    await h.queue.idle()
    assert.equal(h.queue.getJobs()[0].phase, 'done')
  })

  it('does not retry a closed dare', async () => {
    const h = harness({
      startAttempt: async () => {
        throw new ApiError({ status: 409, code: 'DARE_CLOSED', message: 'This dare has closed' })
      },
    })
    h.queue.enqueue('dare_1', 'file:///clip.mp4')
    await h.queue.idle()
    const j = h.queue.getJobs()[0]
    assert.equal(j.phase, 'failed')
    assert.equal(j.fatal, true)
    assert.deepEqual(h.sleeps, [])
  })

  it('honours Retry-After on rate limits', async () => {
    let first = true
    const h = harness({
      startAttempt: async () => {
        if (first) {
          first = false
          throw new ApiError({ status: 429, code: 'RATE_LIMITED', message: 'slow down', retryAfter: 7 })
        }
        return created(1)
      },
    })
    h.queue.enqueue('dare_1', 'file:///clip.mp4')
    await h.queue.idle()
    assert.equal(h.sleeps[0], 7000)
    assert.equal(h.queue.getJobs()[0].phase, 'done')
  })

  it('does not re-upload when only the finishing call failed', async () => {
    let fails = 1
    const h = harness({
      markUploaded: async () => {
        if (fails-- > 0) throw net()
        return attempt('PROCESSING')
      },
    })
    h.queue.enqueue('dare_1', 'file:///clip.mp4')
    await h.queue.idle()
    assert.equal(h.calls.filter((c) => c === 'upload').length, 1)
    assert.equal(h.queue.getJobs()[0].phase, 'done')
  })

  it('shows a processing failure from the server as fatal', async () => {
    const h = harness({ getAttempt: async () => attempt('REJECTED', 'FAILED') })
    h.queue.enqueue('dare_1', 'file:///clip.mp4')
    await h.queue.idle()
    const j = h.queue.getJobs()[0]
    assert.equal(j.phase, 'failed')
    assert.equal(j.fatal, true)
  })

  it('keeps polling while processing, then settles', async () => {
    let polls = 0
    const h = harness({
      getAttempt: async () => (++polls < 3 ? attempt('PROCESSING') : attempt('READY', 'POSTED')),
    })
    h.queue.enqueue('dare_1', 'file:///clip.mp4')
    await h.queue.idle()
    assert.equal(polls, 3)
    assert.equal(h.queue.getJobs()[0].phase, 'done')
  })

  it('processes jobs one at a time, in order', async () => {
    const order: string[] = []
    const h = harness({
      startAttempt: async (dareId) => {
        order.push(dareId)
        return created(1)
      },
    })
    h.queue.enqueue('dare_a', 'file:///a.mp4')
    h.queue.enqueue('dare_b', 'file:///b.mp4')
    await h.queue.idle()
    assert.deepEqual(order, ['dare_a', 'dare_b'])
  })

  it('resumes persisted jobs after a restart', async () => {
    const h = harness()
    h.setSaved([
      { id: 'old', dareId: 'dare_1', videoUri: 'file:///clip.mp4', phase: 'uploading', progress: 0.4, attemptId: 'att_9', retries: 3, error: 'x', fatal: false, createdAt: 1 },
    ])
    await h.queue.restore()
    await h.queue.idle()
    assert.equal(h.queue.getJobs()[0].phase, 'done')
    assert.deepEqual(h.calls.slice(0, 2), ['start', 'upload'])
  })

  it('dismiss removes a job', async () => {
    const h = harness({ startAttempt: async () => { throw new ApiError({ status: 409, code: 'DARE_CLOSED', message: 'closed' }) } })
    const job = h.queue.enqueue('dare_1', 'file:///clip.mp4')
    await h.queue.idle()
    h.queue.dismiss(job.id)
    assert.deepEqual(h.queue.getJobs(), [])
  })
})

describe('retry policy', () => {
  it('backs off exponentially up to a cap', () => {
    assert.equal(backoffMs(0, 1000), 1000)
    assert.equal(backoffMs(3, 1000), 8000)
    assert.equal(backoffMs(10, 1000), 30_000)
    assert.equal(backoffMs(0, 1000, 5), 5000)
  })

  it('retries transport, 429 and 5xx; not other 4xx', () => {
    assert.equal(isRetryable(net()), true)
    assert.equal(isRetryable(new Error('boom')), true)
    assert.equal(isRetryable(new ApiError({ status: 503, code: 'X', message: 'x' })), true)
    assert.equal(isRetryable(new ApiError({ status: 429, code: 'RATE_LIMITED', message: 'x' })), true)
    assert.equal(isRetryable(new ApiError({ status: 404, code: 'NOT_FOUND', message: 'x' })), false)
    assert.equal(isRetryable(new ApiError({ status: 422, code: 'DARE_POLICY_VIOLATION', message: 'x' })), false)
  })
})

describe('enqueue before restore', () => {
  it('keeps previously persisted jobs when a new clip is enqueued first', async () => {
    const h = harness({ getAttempt: async () => attempt('PROCESSING'), startAttempt: async () => { throw new ApiError({ status: 409, code: 'DARE_CLOSED', message: 'closed' }) } })
    h.setSaved([
      { id: 'old', dareId: 'dare_0', videoUri: 'file:///old.mp4', phase: 'failed', progress: 0, attemptId: null, retries: 0, error: 'x', fatal: false, createdAt: 1 },
    ])
    h.queue.enqueue('dare_1', 'file:///new.mp4')
    await h.queue.idle()
    await h.queue.restore()
    assert.deepEqual(h.saved().map((j) => j.id).sort(), ['1000-0', 'old'])
  })
})

describe('retry only trusts what the server confirmed', () => {
  it('re-uploads when the video POST failed after progress reached 100%', async () => {
    let healthy = false
    const h = harness({
      uploadVideo: async (_t, _u, progress) => {
        progress(1)
        if (!healthy) throw new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'response lost' })
      },
    })
    h.queue.enqueue('dare_1', 'file:///clip.mp4')
    await h.queue.idle()
    const failed = h.queue.getJobs()[0]
    assert.equal(failed.phase, 'failed')
    assert.equal(failed.progress, 1)
    assert.equal(h.calls.includes('uploaded'), false, 'never marked uploaded without the video')

    healthy = true
    h.queue.retry(failed.id)
    await h.queue.idle()
    assert.equal(h.queue.getJobs()[0].phase, 'done')
    assert.equal(h.calls.filter((c) => c === 'start').length, 4, 'the retry started a fresh attempt and uploaded again')
  })

  it('does not call markUploaded again after a failed poll, and the job stays retryable', async () => {
    let polls = 0
    const h = harness({
      getAttempt: async () => {
        if (polls++ < 3) throw net()
        return attempt('READY', 'POSTED')
      },
    })
    h.queue.enqueue('dare_1', 'file:///clip.mp4')
    await h.queue.idle()
    const failed = h.queue.getJobs()[0]
    assert.equal(failed.phase, 'failed')
    assert.equal(failed.fatal, false)

    h.queue.retry(failed.id)
    await h.queue.idle()
    assert.equal(h.calls.filter((c) => c === 'uploaded').length, 1)
    assert.equal(h.queue.getJobs()[0].phase, 'done')
  })

  it('keeps a server-side processing FAILED retryable with a fresh attempt, but REJECTED is final', async () => {
    let status: Attempt['clip']['status'] = 'FAILED'
    const h = harness({ getAttempt: async () => attempt(status, status === 'FAILED' ? 'FAILED' : 'PROCESSING') })
    h.queue.enqueue('dare_1', 'file:///clip.mp4')
    await h.queue.idle()
    let j = h.queue.getJobs()[0]
    assert.equal(j.phase, 'failed')
    assert.equal(j.fatal, false)
    assert.equal(j.attemptId, null)

    status = 'REJECTED'
    h.queue.retry(j.id)
    await h.queue.idle()
    j = h.queue.getJobs()[0]
    assert.equal(j.fatal, true)
    assert.equal(h.calls.filter((c) => c === 'start').length, 2)
  })

  it('treats 408 as transient', () => {
    assert.equal(isRetryable(new ApiError({ status: 408, code: 'HTTP_ERROR', message: 'x' })), true)
  })

  it('deletes the local clip when polling gives up, since the server has the video', async () => {
    const h = harness({ getAttempt: async () => attempt('PROCESSING') })
    h.queue.enqueue('dare_1', 'file:///clip.mp4')
    await h.queue.idle()
    assert.equal(h.queue.getJobs()[0].phase, 'done')
    assert.ok(h.calls.includes('discard'))
  })
})
