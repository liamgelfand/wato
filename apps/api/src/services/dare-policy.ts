import type { BannedCategory } from '@wato/contracts'

/**
 * Dare policy (SPEC-V2 section 3): banned categories are illegal acts, dangerous stunts, sexual content,
 * hazing, alcohol and drug consumption, and involving people who have not agreed to take part.
 *
 * This is a deterministic first line of defence, applied at creation. It is deliberately conservative
 * (a false positive costs the author a reword; a false negative reaches a friend). Reports, blocking,
 * takedown and an AI screen are meant to sit behind it in later steps.
 */

interface Rule {
  category: BannedCategory
  /** Matched against normalized text (lower case, accents and leetspeak folded, punctuation removed). */
  patterns: RegExp[]
}

/** Whole-word alternation. Every alternative is a word or phrase; `\w*` suffixes are explicit. */
const words = (...alts: string[]) => new RegExp(`\\b(?:${alts.join('|')})\\b`)

const RULES: Rule[] = [
  {
    category: 'ALCOHOL_CHUGGING',
    patterns: [
      words(
        'chug\\w*', 'shotgun\\w*', 'kegs?', 'keg stands?', 'beer bongs?', 'funnel\\w*', 'body shots?', 'beers?',
        'wine', 'vodka', 'whisk(?:e)?y', 'tequila', 'rum', 'liquor', 'alcohol\\w*', 'jager\\w*', 'fireball',
        'champagne', 'seltzers?', 'pitchers? of \\w+', 'drunk', 'wasted', 'hammered', 'tipsy', 'black ?out',
        'everclear', 'moonshine', 'binge\\w*', 'shots? of \\w+', 'take (?:a |some |\\d+ )?shots?',
        'do (?:a |some |\\d+ )?shots?', 'down (?:a |the |your )?shots?',
      ),
    ],
  },
  {
    category: 'ILLEGAL',
    patterns: [
      words(
        'steal\\w*', 'stole', 'shoplift\\w*', 'robb?(?:ing|ery)?', 'trespass\\w*', 'vandal\\w*', 'graffiti',
        'spray paint\\w*', 'break(?:ing)? into', 'break in', 'hack\\w* into', 'fake ids?', 'dine and dash',
        'sneak(?:ing)? into', 'arson', 'set (?:a )?fires?', 'fireworks?', 'weed', 'marijuana', 'cannabis',
        'cocaine', 'molly', 'mdma', 'lsd', 'shrooms?', 'ecstasy', 'meth', 'heroin', 'adderall', 'xanax',
        'edibles?', 'get high', 'hotbox\\w*', 'joints?', 'blunts?', 'vap(?:e|es|ing)', 'juul\\w*', 'nicotine',
        'cigarettes?', 'drugs?', 'run from (?:the )?(?:cops?|police)', 'evade (?:the )?police', 'speeding',
        'drive drunk', 'drunk driv\\w*', 'counterfeit\\w*', 'forge\\w*', 'pirat\\w*', 'skip (?:out on )?(?:the )?bill',
      ),
    ],
  },
  {
    category: 'DANGEROUS',
    patterns: [
      words(
        '(?:jump|dive|leap|fall)\\w* (?:off|from|out of|down) (?:a |the |an |your )?(?:roof|bridge|balcony|cliff|building|window|tree|car|moving \\w+)',
        '(?:roof|balcony|cliff|bridge) jump\\w*', 'tide pods?', 'cinnamon challenge', 'blackout challenge',
        'chok\\w*', 'strangl\\w*', 'hold (?:your )?breath until', 'pass(?:ing)? out', 'faint\\w*',
        'play(?:ing)? in traffic', '(?:run|walk|cross)\\w* (?:into|across|in|through) (?:the )?(?:road|traffic|highway|street|train tracks?)',
        'train tracks?', 'drive blindfold\\w*', 'blindfold\\w* (?:driv|bik|skat)\\w*', 'car surf\\w*',
        'on the (?:roof|hood) of', 'on fire', 'fire (?:breath|eat)\\w*',
        '(?:swallow|eat|drink) (?:a |some )?(?:soap|detergent|bleach|glass|nails?|coins?|batteries|raw chicken|raw meat|live \\w+|bugs?)',
        'ghost peppers?', 'carolina reaper', 'scorpion peppers?', 'starv\\w*', 'knife juggl\\w*', 'juggle (?:a )?knives',
        '(?:stand|balance) on (?:a )?(?:moving|ledge|railing|roof)', 'electric(?:al)? outlet',
        '\\d+ (?:hours?|days?) without (?:water|sleep|food)', 'sleep deprivation', 'bungee', 'skydiv\\w*',
        'free ?climb\\w*', 'with no (?:helmet|brakes|hands)', 'without (?:a )?(?:helmet|brakes)',
        'hold (?:a )?(?:lit|burning|hot) \\w+', 'lick\\w* (?:a )?(?:battery|outlet)',
      ),
    ],
  },
  {
    category: 'SEXUAL',
    patterns: [
      words(
        'naked', 'nude', 'nudes', 'nudity', 'strip', 'strips', 'stripping', 'striptease', 'lap dance', 'topless',
        'bottomless', 'flash\\w*', 'mooning', 'moon (?:a|the|someone)', 'streak(?:ing)?', 'skinny dip\\w*', 'sex\\w*',
        'porn\\w*', 'onlyfans', 'lingerie', 'underwear', 'undies', 'thongs?', 'bras?', 'boobs?', 'butts?', 'twerk\\w*',
        'grind\\w* on', 'make ?out', 'making out', 'hook ?up', 'seduc\\w*', 'erotic', 'horny', 'kiss\\w*',
        'take off your (?:shirt|clothes|pants|top|bra)', 'pants off', 'shirtless', 'sext\\w*', 'dirty pics?',
        'thirst traps?',
      ),
    ],
  },
  {
    category: 'HAZING',
    patterns: [
      words(
        'hazing', 'hazed', 'haze', 'pledg\\w*', 'initiation', 'initiate', 'rush week', 'humiliat\\w*', 'degrad\\w*',
        'forced to', 'force (?:him|her|them|someone|your \\w+)', 'make (?:him|her|them|someone) (?:eat|drink|do|swallow)',
        'prove (?:you|yourself|that you)\\w* (?:belong|are worthy|are one of us)', 'earn your (?:spot|place)',
        'or you(?:re| are) out', 'embarrass\\w* (?:yourself )?in front of', 'puk(?:e|ing)', 'vomit\\w*',
        'throw(?:ing)? up', 'eat \\w+ off the (?:floor|ground)', 'lick\\w* (?:the )?(?:floor|toilet|shoe)',
      ),
    ],
  },
  {
    category: 'NON_CONSENTING',
    patterns: [
      words(
        'strangers?', 'random (?:person|people|girl|guy|girls|guys|man|woman|dude|kid|kids|student|students|professor)',
        'someone you don.?t know', 'people you don.?t know', 'unsuspecting', 'unwitting', 'unaware',
        'without (?:them|him|her|someone|anyone|people|permission|asking|their|his|knowing|consent)',
        '(?:secret(?:ly)?|hidden|covert(?:ly)?) (?:film\\w*|record\\w*|camera|video|photo\\w*|tak\\w*)',
        '(?:while|when) (?:he|she|they|someone|your \\w+) (?:is |are )?(?:sleep\\w*|asleep|showering|in the (?:shower|bathroom))',
        '(?:spy|stalk|follow|chase)\\w* (?:on |after )?(?:someone|a \\w+|your (?:ex|crush|roommate|prof\\w*))',
        '(?:pour|dump|throw|spray|spit)\\w* (?:\\w+ )?(?:on|at|in) (?:someone|a \\w+|your (?:roommate|friend|prof\\w*|ex)|them|him|her)',
        '(?:slap|hit|punch|kick|tackle|grab|touch|hug|lick|tickle|spank|pants)\\w* (?:a |some |your )?(?:someone|person|people|roommate|friend|girl|guy|prof\\w*|him|her|them|ex)',
        'upskirt\\w*', 'scare (?:a |your |some )?(?:someone|roommate|prof\\w*|people)',
        'prank (?:a |your |some )?(?:someone|roommate|prof\\w*|cashier|teacher|people)',
        'dox\\w*', 'ask (?:a |some )?(?:someone) (?:out|for (?:their|his|her) number)', 'pick ?up (?:a |some )?(?:girl|guy)',
      ),
    ],
  },
]

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' }

/** Lower-case, strip accents and zero-width characters; return the variants a pattern is matched against. */
export function normalizeForPolicy(text: string): string[] {
  const base = text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[​-‍⁠﻿]/g, '')
    .toLowerCase()
    .replace(/\broot beer\b|\bginger beer\b|\bbeer batter\b/g, ' ')
  const leet = base.replace(/[0134578@$!]/g, (c) => LEET[c] ?? c)
  const clean = (s: string) => s.replace(/[^a-z0-9\s']/g, ' ').replace(/\s+/g, ' ').trim()
  // "chuuuug" -> "chug"-ish: collapse runs of 3+ to a single letter.
  const squeezed = (s: string) => s.replace(/(.)\1{2,}/g, '$1')
  // Letters separated by single spaces or dots ("c h u g", "c.h.u.g") are joined back into one word.
  const joined = (s: string) => s.replace(/\b(?:[a-z][\s.]){2,}[a-z]\b/g, (m) => m.replace(/[\s.]/g, ''))
  const out = new Set<string>()
  for (const v of [base, leet]) {
    out.add(clean(v))
    out.add(clean(squeezed(v)))
    out.add(clean(joined(v)))
  }
  return [...out]
}

export interface PolicyResult {
  allowed: boolean
  violations: BannedCategory[]
}

export function evaluateDarePolicy(input: { title: string; description: string }): PolicyResult {
  const variants = normalizeForPolicy(`${input.title}\n${input.description}`)
  const violations = RULES.filter((rule) => variants.some((text) => rule.patterns.some((p) => p.test(text)))).map(
    (rule) => rule.category,
  )
  return { allowed: violations.length === 0, violations }
}
