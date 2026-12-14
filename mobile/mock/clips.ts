import type { ReactionCounts } from '../components/ui/reaction-bar'

// Prototype data only. No API calls.
// Video: Google's public "gtv-videos-bucket" sample clips (ForBigger* series), commonly used for
// player demos. They are landscape and stand-ins only — replace with real uploads before shipping.
const SAMPLE = 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample'

export type MockClip = {
  id: string
  videoUrl: string
  /** Dominant color shown while the first frame loads. */
  tint: string
  dare: string
  group: string
  points: number
  author: { name: string; handle: string }
  comments: number
  reactions: ReactionCounts
}

export const MOCK_CLIPS: MockClip[] = [
  {
    id: 'c1',
    videoUrl: `${SAMPLE}/ForBiggerBlazes.mp4`,
    tint: '#3B1D12',
    dare: 'Eat a whole lemon without flinching',
    group: 'Storrs 4B',
    points: 250,
    author: { name: 'Maya Okafor', handle: 'mayaok' },
    comments: 38,
    reactions: { fire: 212, dead: 1480, wow: 96, w: 41 },
  },
  {
    id: 'c2',
    videoUrl: `${SAMPLE}/ForBiggerEscapes.mp4`,
    tint: '#12263B',
    dare: 'Ask the dining hall for a "secret menu"',
    group: 'McGill Frosh Crew',
    points: 120,
    author: { name: 'Théo Bergeron', handle: 'theob' },
    comments: 12,
    reactions: { fire: 64, dead: 301, wow: 22, w: 9 },
  },
  {
    id: 'c3',
    videoUrl: `${SAMPLE}/ForBiggerFun.mp4`,
    tint: '#1F2E1A',
    dare: 'Backflip off the lounge couch',
    group: 'Storrs 4B',
    points: 400,
    author: { name: 'Jordan Reyes', handle: 'jreyes' },
    comments: 77,
    reactions: { fire: 940, dead: 210, wow: 1803, w: 322 },
  },
  {
    id: 'c4',
    videoUrl: `${SAMPLE}/ForBiggerJoyrides.mp4`,
    tint: '#2E1A2E',
    dare: 'Karaoke a full song in the library',
    group: 'Late Night Library',
    points: 180,
    author: { name: 'Priya Nair', handle: 'priyan' },
    comments: 25,
    reactions: { fire: 178, dead: 512, wow: 40, w: 63 },
  },
  {
    id: 'c5',
    videoUrl: `${SAMPLE}/ForBiggerMeltdowns.mp4`,
    tint: '#2B2412',
    dare: 'Cold plunge, 30 seconds, no sound',
    group: 'McGill Frosh Crew',
    points: 300,
    author: { name: 'Sam Whitlock', handle: 'samw' },
    comments: 54,
    reactions: { fire: 401, dead: 88, w: 270, wow: 135 },
  },
]

export function getClip(id: string | undefined) {
  return MOCK_CLIPS.find((c) => c.id === id)
}

export const MOCK_PEOPLE = [
  { name: 'Maya Okafor' },
  { name: 'Théo Bergeron' },
  { name: 'Jordan Reyes' },
  { name: 'Priya Nair' },
  { name: 'Sam Whitlock' },
  { name: 'Ana Costa' },
]
