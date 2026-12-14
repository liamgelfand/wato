import type { Attempt, CreatedAttempt } from '../api-v2/endpoints'
import { isApiError } from '../api-v2/errors'

export type UploadPhase = 'queued' | 'starting' | 'uploading' | 'finalizing' | 'processing' | 'done' | 'failed'

export type UploadJob = {
  id: string
  dareId: string
  videoUri: string
  phase: UploadPhase
  /** 0..1 of the video upload. */
  progress: number
  attemptId: string | null
  /** Retries used since the last successful step (reset on success and on manual retry). */
  retries: number
  error: string | null
  /** True when the failure will not heal by retrying (e.g. the dare closed). */
  fatal: boolean
  createdAt: number
  /**
   * How far the server has confirmed this job. `uploaded` is set only after the video POST resolved with a 2xx
   * (progress reaching 1 is not proof: the response can still fail); `finalized` after markUploaded succeeded.
   * Absent on jobs saved by older builds, which safely start over.
   */
  stage?: 'none' | 'uploaded' | 'finalized'
}

/** Everything the queue needs from the outside world; faked in tests. */
export type UploadDeps = {
  startAttempt(dareId: string): Promise<CreatedAttempt>
  /** POST the file to the Stream direct-upload target, reporting 0..1. Rejects on any non-2xx. */
  uploadVideo(target: CreatedAttempt['upload']['video'], uri: string, onProgress: (fraction: number) => void): Promise<void>
  markUploaded(attemptId: string): Promise<Attempt>
  getAttempt(attemptId: string): Promise<Attempt>
  sleep(ms: number): Promise<void>
  now(): number
  store: { load(): Promise<UploadJob[]>; save(jobs: UploadJob[]): Promise<void> }
  /** Delete the local video once the server has it. */
  discardFile?(uri: string): Promise<void>
}

export type QueueOptions = {
  maxRetries?: number
  baseDelayMs?: number
  pollMs?: number
  maxPolls?: number
}

type Listener = () => void

const ACTIVE: UploadPhase[] = ['queued', 'starting', 'uploading', 'finalizing', 'processing']

export function isActive(j: UploadJob) {
  return ACTIVE.includes(j.phase)
}

/** Exponential backoff, capped. Retry-After wins when the server sent it. */
export function backoffMs(retry: number, base: number, retryAfterSec?: number) {
  if (retryAfterSec) return Math.min(retryAfterSec * 1000, 60_000)
  return Math.min(base * 2 ** retry, 30_000)
}

/** Network trouble, rate limits and 5xx heal on their own; other 4xx (closed dare, bad request) do not. */
export function isRetryable(e: unknown) {
  if (!isApiError(e)) return true // transport errors from the upload step
  return e.isNetwork || e.status === 0 || e.status === 408 || e.status === 429 || e.status >= 500
}

const errMessage = (e: unknown) => (e instanceof Error ? e.message : 'Upload failed')

export function processingFailure(a: Attempt) {
  return a.clip.status === 'REJECTED' ? 'That clip was too long or was rejected.' : "We couldn't process that clip."
}

/**
 * Serial, resumable upload pipeline: start attempt -> upload video -> mark uploaded -> poll until processed.
 * Jobs persist so a killed app resumes. Direct-upload slots are single use, so a retry of the upload step
 * always starts a fresh attempt (the API restarts an unfinished one and deletes the old video).
 */
export class UploadQueue {
  private jobs: UploadJob[] = []
  private listeners = new Set<Listener>()
  private running = false
  private loaded: Promise<void> | null = null
  private seq = 0
  private opts: Required<QueueOptions>

  constructor(
    private deps: UploadDeps,
    opts: QueueOptions = {},
  ) {
    this.opts = { maxRetries: 4, baseDelayMs: 1000, pollMs: 2000, maxPolls: 60, ...opts }
  }

  subscribe = (l: Listener) => {
    this.listeners.add(l)
    return () => {
      this.listeners.delete(l)
    }
  }

  getJobs = () => this.jobs

  private emit() {
    for (const l of [...this.listeners]) l()
  }

  private patch(id: string, p: Partial<UploadJob>) {
    this.jobs = this.jobs.map((j) => (j.id === id ? { ...j, ...p } : j))
    this.emit()
  }

  private async persist() {
    // Never save before the stored jobs are merged in, or the file would be overwritten without them.
    await this.restore()
    await this.deps.store.save(this.jobs.filter((j) => j.phase !== 'done')).catch(() => undefined)
  }

  /** Restore persisted jobs and resume anything unfinished. Safe to call more than once. */
  restore(): Promise<void> {
    this.loaded ??= (async () => {
      const saved = await this.deps.store.load().catch(() => [] as UploadJob[])
      const have = new Set(this.jobs.map((j) => j.id))
      const revived = saved
        .filter((j) => !have.has(j.id))
        // An interrupted upload starts over; a job already handed to the server just resumes.
        .map((j) => (j.phase === 'starting' || j.phase === 'uploading' ? { ...j, phase: 'queued' as const, progress: 0, stage: 'none' as const } : j))
        // A job saved mid-finishing without a recorded stage cannot prove the video arrived: upload again.
        .map((j) => ((j.phase === 'finalizing' || j.phase === 'processing') && !j.stage ? { ...j, phase: 'queued' as const, progress: 0, stage: 'none' as const } : j))
        .map((j) => (isActive(j) ? { ...j, retries: 0 } : j))
      this.jobs = [...this.jobs, ...revived]
      this.emit()
      void this.pump()
    })()
    return this.loaded
  }

  enqueue(dareId: string, videoUri: string): UploadJob {
    const job: UploadJob = {
      id: `${this.deps.now()}-${this.seq++}`,
      dareId,
      videoUri,
      phase: 'queued',
      progress: 0,
      attemptId: null,
      retries: 0,
      error: null,
      fatal: false,
      createdAt: this.deps.now(),
    }
    this.jobs = [...this.jobs, job]
    this.emit()
    void this.persist()
    void this.pump()
    return job
  }

  retry(id: string) {
    const j = this.jobs.find((x) => x.id === id)
    if (!j || j.phase !== 'failed') return
    // Resume only from what the server confirmed: never skip the upload on the strength of progress alone,
    // and never repeat markUploaded once it succeeded (a repeat can 409 and strand the job).
    const resumeAt = j.attemptId !== null && !j.fatal ? j.stage : undefined
    this.patch(
      id,
      resumeAt === 'finalized'
        ? { phase: 'processing', retries: 0, error: null }
        : resumeAt === 'uploaded'
          ? { phase: 'finalizing', retries: 0, error: null }
          : { phase: 'queued', retries: 0, error: null, fatal: false, progress: 0, attemptId: null, stage: 'none' },
    )
    void this.pump()
  }

  dismiss(id: string) {
    this.jobs = this.jobs.filter((j) => j.id !== id)
    this.emit()
    void this.persist()
  }

  /** Resolves when the pump has nothing left to run (tests, app-background hooks). */
  async idle() {
    while (this.running) await new Promise<void>((r) => setTimeout(r, 0))
  }

  private async pump() {
    if (this.running) return
    this.running = true
    try {
      for (let next = this.jobs.find(isActive); next; next = this.jobs.find(isActive)) {
        await this.run(next.id)
        await this.persist()
      }
    } finally {
      this.running = false
    }
  }

  private get(id: string) {
    return this.jobs.find((j) => j.id === id)
  }

  private async run(id: string) {
    for (;;) {
      try {
        await this.step(id)
        return
      } catch (e) {
        const job = this.get(id)
        if (!job) return // dismissed mid-flight
        const fatal = !isRetryable(e)
        if (fatal || job.retries >= this.opts.maxRetries) {
          this.patch(id, { phase: 'failed', error: isApiError(e) ? e.message : errMessage(e), fatal })
          return
        }
        const wait = backoffMs(job.retries, this.opts.baseDelayMs, isApiError(e) ? e.retryAfter : undefined)
        this.patch(id, { retries: job.retries + 1, error: errMessage(e) })
        await this.deps.sleep(wait)
        if (!this.get(id)) return
      }
    }
  }

  private async step(id: string) {
    let job = this.get(id)!
    if (job.phase !== 'processing' && job.phase !== 'finalizing') {
      this.patch(id, { phase: 'starting', progress: 0, stage: 'none' })
      const created = await this.deps.startAttempt(job.dareId)
      this.patch(id, { attemptId: created.attempt.id, phase: 'uploading' })
      await this.deps.uploadVideo(created.upload.video, job.videoUri, (f) =>
        this.patch(id, { progress: Math.max(0, Math.min(1, f)) }),
      )
      this.patch(id, { phase: 'finalizing', progress: 1, retries: 0, error: null, stage: 'uploaded' })
    }
    job = this.get(id)!
    if (job.phase === 'finalizing') {
      await this.deps.markUploaded(job.attemptId!)
      this.patch(id, { phase: 'processing', retries: 0, error: null, stage: 'finalized' })
    }
    await this.pollProcessing(id)
  }

  private async pollProcessing(id: string) {
    for (let i = 0; i < this.opts.maxPolls; i++) {
      const job = this.get(id)
      if (!job) return
      const attempt = await this.deps.getAttempt(job.attemptId!)
      if (attempt.status === 'FAILED' || attempt.clip.status === 'FAILED' || attempt.clip.status === 'REJECTED') {
        this.patch(id, { phase: 'failed', fatal: attempt.clip.status === 'REJECTED', error: processingFailure(attempt), stage: 'none', attemptId: null })
        return
      }
      if (attempt.clip.status === 'READY') {
        this.patch(id, { phase: 'done', progress: 1, error: null })
        await this.deps.discardFile?.(job.videoUri).catch(() => undefined)
        return
      }
      await this.deps.sleep(this.opts.pollMs)
    }
    // Still processing after a long wait: the server finishes it on its own and the clip appears when ready.
    const job = this.get(id)
    this.patch(id, { phase: 'done' })
    if (job) await this.deps.discardFile?.(job.videoUri).catch(() => undefined)
  }
}
