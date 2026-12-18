// Rules and numbers for the casino games that both sides need to agree on.

export type GameKind = 'roulette' | 'wheel' | 'race' | 'arm' | 'craps' | 'plinko' | 'blackjack' | 'poker';

export const GAME_NAMES: Record<GameKind, string> = {
  roulette: 'Roulette',
  wheel: 'Prize Wheel',
  race: 'Horse Races',
  arm: 'Arm Wrestling',
  craps: 'Craps',
  plinko: 'Plinko',
  blackjack: 'Blackjack',
  poker: 'Poker',
};

/** Chip sizes for the betting games. */
export const CHIPS = [1, 5, 25, 100];

// -------------------------------------------------------------- roulette
// Single-zero wheel: the house keeps 1/37 (about 2.7%) on every bet.

export const ROULETTE_ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
export const ROULETTE_RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
export const ROULETTE_OUTSIDE = ['red', 'black', 'odd', 'even', 'low', 'high', 'd1', 'd2', 'd3', 'c1', 'c2', 'c3'];

export function rouletteSpotValid(spot: string): boolean {
  if (ROULETTE_OUTSIDE.includes(spot)) return true;
  const m = /^n(\d{1,2})$/.exec(spot);
  return !!m && Number(m[1]) <= 36;
}

/** How many times the stake comes back (stake included) if `n` lands. 0 = lost. */
export function rouletteReturn(spot: string, n: number): number {
  if (spot[0] === 'n') return Number(spot.slice(1)) === n ? 36 : 0;
  if (n === 0) return 0;
  switch (spot) {
    case 'red': return ROULETTE_RED.has(n) ? 2 : 0;
    case 'black': return ROULETTE_RED.has(n) ? 0 : 2;
    case 'odd': return n % 2 ? 2 : 0;
    case 'even': return n % 2 ? 0 : 2;
    case 'low': return n <= 18 ? 2 : 0;
    case 'high': return n >= 19 ? 2 : 0;
    case 'd1': return n <= 12 ? 3 : 0;
    case 'd2': return n > 12 && n <= 24 ? 3 : 0;
    case 'd3': return n > 24 ? 3 : 0;
    case 'c1': return n % 3 === 1 ? 3 : 0;
    case 'c2': return n % 3 === 2 ? 3 : 0;
    case 'c3': return n % 3 === 0 ? 3 : 0;
  }
  return 0;
}

// ----------------------------------------------------------- prize wheel
// 24 segments. "x7" means your stake comes back seven-fold. Pays back 87.5-91.7%.

export const WHEEL_SEGMENTS = ['x22', 'x2', 'x3', 'x2', 'x7', 'x2', 'x3', 'x2', 'x11', 'x2', 'x3', 'x2', 'x3', 'x7', 'x2', 'x3', 'x2', 'x11', 'x2', 'x3', 'x2', 'x7', 'x3', 'x2'];
export const WHEEL_SPOTS = ['x2', 'x3', 'x7', 'x11', 'x22'];

// ---------------------------------------------------------------- plinko
// The ball falls through 10 rows of pegs, left or right at random each time.
// Edges are rare and pay big; the middle loses. Pays back about 91.8%.

export const PLINKO_ROWS = 10;
export const PLINKO_MULT = [30, 8, 3, 1, 0.5, 0, 0.5, 1, 3, 8, 30];
export const PLINKO_BETS = [2, 10, 50];

// ------------------------------------------------------------- blackjack

export const BJ_SEATS = 5;
export const BJ_MIN = 5;
export const BJ_MAX = 100;
export const BJ_CHIPS = [5, 10, 25, 50];

// ----------------------------------------------------------------- poker

export const POKER_SEATS = 6;
export const POKER_SB = 1;
export const POKER_BB = 2;
/** You sit down with up to this much; it is the most you can lose in one hand. */
export const POKER_BUYIN = 100;
export const POKER_MIN_BUYIN = 20;

// ----------------------------------------------------------------- craps

export const CRAPS_SPOTS = ['pass', 'dont', 'field', 'any7'];
export const CRAPS_MAX = 100;

// --------------------------------------------------------- arm wrestling

export const ARM_STAKES = [5, 25, 100];
