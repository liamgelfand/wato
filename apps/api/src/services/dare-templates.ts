import type { DareCategory, DareTemplate } from '@wato/contracts'

/** Curated starting points. Every entry must pass the dare policy (enforced by a unit test). */
export const DARE_TEMPLATES: readonly DareTemplate[] = [
  { id: 'funny-sing-menu', category: 'FUNNY', title: 'Sing the menu', description: 'Sing every item on a dining hall menu board like an opera star, in under 30 seconds.' },
  { id: 'funny-news-anchor', category: 'FUNNY', title: 'Breaking news', description: 'Report on something boring in your room like it is the biggest news story of the year.' },
  { id: 'funny-silent-movie', category: 'FUNNY', title: 'Silent movie scene', description: 'Act out a dramatic movie scene with no sound and only facial expressions.' },
  { id: 'funny-slow-mo-walk', category: 'FUNNY', title: 'Slow-motion hallway walk', description: 'Walk down your hallway in slow motion while humming a dramatic soundtrack.' },
  { id: 'funny-accent-day', category: 'FUNNY', title: 'One accent, one minute', description: 'Hold a conversation with a friend who is in on it using only a silly accent for a full minute.' },
  { id: 'fitness-wall-sit', category: 'FITNESS', title: 'Wall sit showdown', description: 'Hold a wall sit for 30 seconds while reciting the alphabet backwards.' },
  { id: 'fitness-pushups', category: 'FITNESS', title: 'Pushup ladder', description: 'Do as many clean pushups as you can in 30 seconds. Stop if anything hurts.' },
  { id: 'fitness-plank-story', category: 'FITNESS', title: 'Plank storytime', description: 'Hold a plank while telling a story about your hardest class this semester.' },
  { id: 'fitness-stairs-walk', category: 'FITNESS', title: 'Stair climb timer', description: 'Walk up the stairs of your building as fast as you comfortably can and film the timer.' },
  { id: 'skill-trick-shot', category: 'SKILL', title: 'Desk trick shot', description: 'Land a crumpled paper in a bin from across the room in three tries or fewer.' },
  { id: 'skill-bottle-flip', category: 'SKILL', title: 'Bottle flip chain', description: 'Land three water bottle flips in a row on camera.' },
  { id: 'skill-juggle', category: 'SKILL', title: 'Three-ball juggle', description: 'Juggle three soft items, like socks or foam balls, for ten catches.' },
  { id: 'skill-party-trick', category: 'SKILL', title: 'Learn it in a day', description: 'Learn one new party trick in a day and perform it for the group.' },
  { id: 'creative-cardboard', category: 'CREATIVE', title: 'Cardboard costume', description: 'Build a costume from cardboard and tape in 10 minutes and model it for the group.' },
  { id: 'creative-theme-song', category: 'CREATIVE', title: 'Theme song', description: 'Write and perform a 20 second theme song about your week.' },
  { id: 'creative-whiteboard', category: 'CREATIVE', title: 'Whiteboard masterpiece', description: 'Draw a mural on a whiteboard in your room in one minute.' },
  { id: 'creative-impressions', category: 'CREATIVE', title: 'Impression round', description: 'Do three impressions of your favorite cartoon characters back to back.' },
  { id: 'food-blind-taste', category: 'FOOD', title: 'Blind taste test', description: 'Taste three snacks blindfolded, served by a friend you trust, and guess each one.' },
  { id: 'food-dorm-gourmet', category: 'FOOD', title: 'Dorm gourmet', description: 'Make the fanciest meal you can from what is in your room and present it like a chef.' },
  { id: 'food-cereal-mix', category: 'FOOD', title: 'Cereal remix', description: 'Mix three cereals into one bowl and give an honest review.' },
  { id: 'social-compliment', category: 'SOCIAL', title: 'Compliment chain', description: 'Send a heartfelt compliment to each person in the group chat and film yourself reading it out.' },
  { id: 'social-photo-recreate', category: 'SOCIAL', title: 'Recreate a photo', description: 'Recreate a funny old group photo with the same friends and poses.' },
  { id: 'social-handshake', category: 'SOCIAL', title: 'Secret handshake', description: 'Invent a handshake with a friend who agrees and teach it to the group in 30 seconds.' },
  { id: 'outdoors-golden-hour', category: 'OUTDOORS', title: 'Golden hour clip', description: 'Film the best view you can find on campus at golden hour, from a safe path.' },
  { id: 'outdoors-leaf-pile', category: 'OUTDOORS', title: 'Leaf pile cinema', description: 'Rake a giant pile of leaves and film a slow-motion toss of handfuls into the air.' },
  { id: 'outdoors-snowman', category: 'OUTDOORS', title: 'Speed snowman', description: 'Build the best snowman you can in three minutes, weather permitting.' },
]

const byId = new Map(DARE_TEMPLATES.map((t) => [t.id, t]))

export const findTemplate = (id: string): DareTemplate | undefined => byId.get(id)

export const listTemplates = (category?: DareCategory): DareTemplate[] =>
  DARE_TEMPLATES.filter((t) => !category || t.category === category)
