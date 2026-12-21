import type { Env } from '../config/env.js'
import type { AppContext } from '../lib/router.js'

export type MatchLabel = 'MATCHES' | 'UNSURE'

export interface MatchInput {
  attemptId: string
  streamUid: string
  title: string
  description: string
  /** Presigned URL of the clip's poster frame, when one was uploaded. */
  posterUrl: string | null
}

/** Soft hint only: null means "no opinion". It never blocks, removes or reorders a clip. */
export interface MatchProvider {
  check(input: MatchInput): Promise<MatchLabel | null>
}

export const noneMatchProvider: MatchProvider = { check: async () => null }

/** Deterministic stand-in for local development and tests. */
export const mockMatchProvider: MatchProvider = { check: async () => 'MATCHES' }

const PROMPT = (title: string, description: string) =>
  `A student posted a short video for this challenge.\nTitle: ${title}\nDescription: ${description}\n` +
  'Based on the attached frame (if any) and the challenge text, does the clip plausibly attempt this challenge? ' +
  'Answer with exactly one word: MATCHES, UNSURE or NO.'

export function anthropicMatchProvider(apiKey: string, model: string, fetchImpl: typeof fetch = fetch): MatchProvider {
  return {
    async check(input) {
      const content: unknown[] = []
      if (input.posterUrl) {
        const img = await fetchImpl(input.posterUrl)
        const type = img.headers.get('content-type') ?? 'image/jpeg'
        if (img.ok && /^image\/(jpeg|png|webp|gif)$/.test(type)) {
          content.push({ type: 'image', source: { type: 'base64', media_type: type, data: Buffer.from(await img.arrayBuffer()).toString('base64') } })
        }
      }
      content.push({ type: 'text', text: PROMPT(input.title, input.description) })
      const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, max_tokens: 8, messages: [{ role: 'user', content }] }),
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) return null
      const body = (await res.json()) as { content?: { type: string; text?: string }[] }
      const word = body.content?.find((c) => c.type === 'text')?.text?.trim().toUpperCase()
      return word === 'MATCHES' || word === 'UNSURE' ? word : null
    },
  }
}

export function createMatchProvider(env: Pick<Env, 'MATCH_PROVIDER' | 'ANTHROPIC_API_KEY' | 'MATCH_MODEL'>): MatchProvider {
  if (env.MATCH_PROVIDER === 'mock') return mockMatchProvider
  if (env.MATCH_PROVIDER === 'anthropic' && env.ANTHROPIC_API_KEY) return anthropicMatchProvider(env.ANTHROPIC_API_KEY, env.MATCH_MODEL)
  return noneMatchProvider
}

/** Fire-and-forget after a clip posts: stores the label, swallows every failure. */
export async function labelMatch(ctx: AppContext, attemptId: string): Promise<void> {
  try {
    const row = await ctx.db.dareAttempt.findUnique({
      where: { id: attemptId },
      select: { dare: { select: { title: true, description: true } }, clip: { select: { streamUid: true, posterKey: true } } },
    })
    if (!row?.clip) return
    const posterUrl = row.clip.posterKey ? await ctx.media.storage.presignGet(row.clip.posterKey, 300) : null
    const label = await ctx.match.check({ attemptId, streamUid: row.clip.streamUid, title: row.dare.title, description: row.dare.description, posterUrl })
    if (label) await ctx.db.dareAttempt.update({ where: { id: attemptId }, data: { matchLabel: label } })
  } catch (err) {
    // A failed hint is never worth surfacing; the clip is already posted.
    void err
  }
}
