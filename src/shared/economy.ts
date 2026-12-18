// The rules of the economy, shared by both sides: the skill tree, pickpocket
// odds and the slot machine's paytable. Balance changes happen here.

import { BOTTLE_CARRY_CAP, PLAYER_SPEED, RUMMAGE_MS } from './config';

// ------------------------------------------------------------ skill tree

export type SkillKey = 'fingers' | 'talker' | 'pockets' | 'hands' | 'feet';
export type Skills = Partial<Record<SkillKey, number>>;

export interface SkillDef {
  key: SkillKey;
  name: string;
  branch: 'Thief' | 'Scavenger' | 'Athlete';
  blurb: string;
  /** cost of each level, in order */
  costs: number[];
  /** what each level gives, for display */
  effect: (level: number) => string;
  requires?: { key: SkillKey; level: number };
}

export const SKILLS: SkillDef[] = [
  {
    key: 'fingers',
    name: 'Light Fingers',
    branch: 'Thief',
    blurb: 'A wider sweet spot on the pickpocket wheel.',
    costs: [40, 100, 220, 450, 900],
    effect: (l) => `${Math.round(pickWindow({ fingers: l }) * 100)}% of the wheel (thin wallets)`,
  },
  {
    key: 'talker',
    name: 'Smooth Talker',
    branch: 'Thief',
    blurb: 'Talk your way down to a smaller fine when caught.',
    costs: [60, 150, 350],
    effect: (l) => (l ? `-${l * 20}% fines` : 'full fines'),
    requires: { key: 'fingers', level: 2 },
  },
  {
    key: 'pockets',
    name: 'Deep Pockets',
    branch: 'Scavenger',
    blurb: 'Carry more bottles before you have to sell.',
    costs: [20, 50, 120, 250],
    effect: (l) => `${bottleCap({ pockets: l })} bottles`,
  },
  {
    key: 'hands',
    name: 'Quick Hands',
    branch: 'Scavenger',
    blurb: 'Search trash cans faster.',
    costs: [25, 70, 160],
    effect: (l) => `${(rummageMs({ hands: l }) / 1000).toFixed(1)}s per search`,
    requires: { key: 'pockets', level: 1 },
  },
  {
    key: 'feet',
    name: 'Quick Feet',
    branch: 'Athlete',
    blurb: 'Walk faster. Not useful, exactly, but it feels great.',
    costs: [30, 80, 180, 400],
    effect: (l) => (l ? `+${l * 7}% speed` : 'normal speed'),
  },
];

export const lvl = (s: Skills, k: SkillKey) => Math.max(0, Math.floor(s[k] ?? 0));
export const playerSpeed = (s: Skills) => PLAYER_SPEED * (1 + 0.07 * lvl(s, 'feet'));
export const bottleCap = (s: Skills) => BOTTLE_CARRY_CAP + 4 * lvl(s, 'pockets');
export const rummageMs = (s: Skills) => Math.round(RUMMAGE_MS * (1 - 0.18 * lvl(s, 'hands')));

/** Why a skill can't be bought right now, or null if it can. */
export function buyBlocker(s: Skills, money: number, key: SkillKey): string | null {
  const def = SKILLS.find((d) => d.key === key);
  if (!def) return 'No such skill.';
  const level = lvl(s, key);
  if (level >= def.costs.length) return 'Already maxed out.';
  if (def.requires && lvl(s, def.requires.key) < def.requires.level) {
    const need = SKILLS.find((d) => d.key === def.requires!.key)!;
    return `Needs ${need.name} level ${def.requires.level}.`;
  }
  if (money < def.costs[level]) return `Costs $${def.costs[level]}.`;
  return null;
}

// ----------------------------------------------------------- pickpocket

/** Fraction of the wheel that counts as a hit on the easiest mark. A tiny sliver with no training. */
export const pickWindow = (s: Skills) => 0.06 + 0.04 * lvl(s, 'fingers');
/** You get this many trips of the needle before you lose your nerve. */
export const PICK_TURNS = 3;

/**
 * Every wandering NPC carries a thin, average or fat wallet. The more there is
 * to steal, the smaller the sweet spot and the faster the needle.
 */
export interface MarkTier {
  name: string;
  /** shown on the action prompt */
  tag: string;
  lootMin: number;
  lootMax: number;
  /** multiplies the sweet spot's size */
  windowScale: number;
  /** one trip of the needle around the wheel, in ms */
  periodMs: number;
}
export const MARK_TIERS: MarkTier[] = [
  { name: 'Thin wallet', tag: '$', lootMin: 3, lootMax: 6, windowScale: 1, periodMs: 1050 },
  { name: 'Average wallet', tag: '$$', lootMin: 9, lootMax: 15, windowScale: 0.7, periodMs: 930 },
  { name: 'Fat wallet', tag: '$$$', lootMin: 22, lootMax: 34, windowScale: 0.45, periodMs: 820 },
];
/** Which wallet an NPC carries today (about half thin, a third average, the rest fat). Reshuffled every day. */
export function markTier(npcIndex: number, day: number): number {
  let h = Math.imul(npcIndex + 1, 2654435761) ^ Math.imul(day + 7, 40503);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  const r = ((h ^ (h >>> 13)) >>> 0) % 100;
  return r < 50 ? 0 : r < 85 ? 1 : 2;
}
/** After any attempt the mark keeps a hand on their wallet for a while. */
export const PICK_WARY_MS = 90_000;
/** Fine for getting caught: $15 plus 5% of what you're carrying, never more than $100 (or than you have). */
export const pickFine = (s: Skills, money: number) => Math.min(money, Math.round(Math.min(100, 15 + money * 0.05) * (1 - 0.2 * lvl(s, 'talker'))));

/** Shortest distance between two points on a wheel, both given as 0..1. */
export function wheelDistance(a: number, b: number): number {
  const d = Math.abs((((a - b) % 1) + 1) % 1);
  return Math.min(d, 1 - d);
}

// ------------------------------------------------------------------ heat

/** Get caught this many times in one day and security bars you from gambling until the reset. */
export const HEAT_MAX = 3;

// ----------------------------------------------------------------- slots

export const SLOT_SYMBOLS = ['cherry', 'lemon', 'bell', 'bar', 'seven', 'diamond'] as const;
/** How often each symbol lands on a reel, out of 100. */
export const SLOT_WEIGHTS = [30, 25, 18, 14, 9, 4];
/** Payout multiplier for three of a kind. */
export const SLOT_TRIPLE = [5, 6, 12, 25, 75, 250];
export const SLOT_BETS = [1, 5, 25];

export function spinReel(rand: () => number): number {
  let r = rand() * 100;
  for (let i = 0; i < SLOT_WEIGHTS.length; i++) {
    r -= SLOT_WEIGHTS[i];
    if (r < 0) return i;
  }
  return 0;
}

/** Multiplier of the bet that a spin pays (0 = nothing). */
export function slotMultiplier(reels: number[]): number {
  const [a, b, c] = reels;
  if (a === b && b === c) return SLOT_TRIPLE[a];
  const cherries = reels.filter((s) => s === 0).length;
  if (cherries === 2) return 2; // any two cherries
  if (a === b && a !== 0) return 1; // a matching pair on the first two reels: money back
  return 0;
}

/** Long-run share of bets paid back (computed exactly from the weights). */
export function slotReturn(): number {
  let total = 0;
  for (let a = 0; a < 6; a++)
    for (let b = 0; b < 6; b++)
      for (let c = 0; c < 6; c++) total += (SLOT_WEIGHTS[a] * SLOT_WEIGHTS[b] * SLOT_WEIGHTS[c] * slotMultiplier([a, b, c])) / 1e6;
  return total;
}
