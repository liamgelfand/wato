import type { ReactionKind } from '../components/ui/reaction-bar'

// Stand-in for the real API so screens can exercise optimistic UI. Replace with lib/api calls.
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export async function syncReaction(_clipId: string, _kind: ReactionKind | null) {
  await wait(450)
}

export async function loadFeed() {
  await wait(900)
}
