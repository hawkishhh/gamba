// Playing cards. A card is a number 0-51: rank = c % 13 (0 = Ace ... 12 = King),
// suit = floor(c / 13). Shared by blackjack and poker on both sides.

export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const SUITS = ['♠', '♥', '♦', '♣'];
export const rankOf = (c: number) => c % 13;
export const suitOf = (c: number) => Math.floor(c / 13) % 4;
export const cardName = (c: number) => RANKS[rankOf(c)] + SUITS[suitOf(c)];

/** A shuffled shoe of `decks` full decks. */
export function newShoe(decks: number, rand: () => number = Math.random): number[] {
  const shoe: number[] = [];
  for (let d = 0; d < decks; d++) for (let c = 0; c < 52; c++) shoe.push(c);
  for (let i = shoe.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [shoe[i], shoe[j]] = [shoe[j], shoe[i]];
  }
  return shoe;
}

// ------------------------------------------------------------ blackjack

export function bjValue(cards: number[]): { total: number; soft: boolean } {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    const r = rankOf(c);
    if (r === 0) {
      aces++;
      total += 11;
    } else total += Math.min(10, r + 1);
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  return { total, soft: aces > 0 };
}
/** What a single card counts for (ace = 11, faces = 10). */
export const bjCard = (c: number) => (rankOf(c) === 0 ? 11 : Math.min(10, rankOf(c) + 1));

// ---------------------------------------------------------------- poker

export const HAND_NAMES = ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush'];
const pv = (c: number) => (rankOf(c) === 0 ? 14 : rankOf(c) + 1);

/** Score of exactly five cards. Higher is better; equal scores tie. */
export function rank5(cards: number[]): number {
  const vals = cards.map(pv).sort((a, b) => b - a);
  const flush = cards.every((c) => suitOf(c) === suitOf(cards[0]));
  const counts = new Map<number, number>();
  for (const v of vals) counts.set(v, (counts.get(v) ?? 0) + 1);
  // group by how many of each, then by value
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  let straightHigh = 0;
  if (groups.length === 5) {
    if (vals[0] - vals[4] === 4) straightHigh = vals[0];
    else if (vals[0] === 14 && vals[1] === 5) straightHigh = 5; // A-2-3-4-5
  }
  let cat: number;
  if (straightHigh && flush) cat = 8;
  else if (groups[0][1] === 4) cat = 7;
  else if (groups[0][1] === 3 && groups[1][1] === 2) cat = 6;
  else if (flush) cat = 5;
  else if (straightHigh) cat = 4;
  else if (groups[0][1] === 3) cat = 3;
  else if (groups[0][1] === 2 && groups[1][1] === 2) cat = 2;
  else if (groups[0][1] === 2) cat = 1;
  else cat = 0;
  const order = straightHigh ? [straightHigh] : groups.map((g) => g[0]);
  let score = cat;
  for (let i = 0; i < 5; i++) score = score * 15 + (order[i] ?? 0);
  return score;
}

/** Best five-card hand out of five to seven cards. */
export function bestHand(cards: number[]): { score: number; name: string } {
  let best = -1;
  const n = cards.length;
  const tryWithout = (a: number, b: number) => {
    const hand: number[] = [];
    for (let i = 0; i < n; i++) if (i !== a && i !== b) hand.push(cards[i]);
    const sc = rank5(hand);
    if (sc > best) best = sc;
  };
  if (n === 5) best = rank5(cards);
  else if (n === 6) for (let a = 0; a < 6; a++) tryWithout(a, -1);
  else for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) tryWithout(a, b);
  return { score: best, name: HAND_NAMES[Math.floor(best / 15 ** 5)] };
}

/**
 * What to tell a player about their own hand. A pair (or more) that lies
 * entirely in the shared cards belongs to everyone, so it is labelled as such
 * instead of being announced as the player's own.
 */
export function handLabel(hole: number[], board: number[]): string {
  if (board.length < 3) return '';
  const cat = (score: number) => Math.floor(score / 15 ** 5);
  const mine = cat(bestHand([...hole, ...board]).score);
  let shared: number;
  if (board.length === 5) shared = cat(rank5(board));
  else {
    const counts = new Map<number, number>();
    for (const c of board) counts.set(pv(c), (counts.get(pv(c)) ?? 0) + 1);
    const g = [...counts.values()].sort((a, b) => b - a);
    shared = g[0] === 4 ? 7 : g[0] === 3 ? 3 : g[0] === 2 && g[1] === 2 ? 2 : g[0] === 2 ? 1 : 0;
  }
  if (mine > 0 && mine === shared) return `${HAND_NAMES[mine]} on the board (everyone has it)`;
  return HAND_NAMES[mine];
}
