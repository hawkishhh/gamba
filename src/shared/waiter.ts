// The waiter job: take an order at the bar, mix it, carry it to the guest.
// Shared by the server (which decides the tip) and the client (which draws it).

import { objects, stations, type Station } from './map';
import { TILE } from './config';

export const INGREDIENTS = [
  { name: 'Rum', color: '#b5651d' },
  { name: 'Gin', color: '#bfe8f2' },
  { name: 'Cola', color: '#4a2c1a' },
  { name: 'Lime', color: '#7ed957' },
  { name: 'Mint', color: '#2fa36b' },
  { name: 'Cherry', color: '#e0465a' },
  { name: 'Orange', color: '#ff9f43' },
  { name: 'Ice', color: '#e8f6ff' },
] as const;

/** Each drink is three different ingredients; the order you add them doesn't matter. */
export const DRINKS: { name: string; ing: [number, number, number]; color: string }[] = [
  { name: 'Lucky Seven', ing: [0, 2, 7], color: '#6b3a1e' },
  { name: 'High Roller', ing: [1, 3, 7], color: '#cdeec0' },
  { name: 'Snake Eyes', ing: [0, 3, 4], color: '#8fce6a' },
  { name: 'Double Down', ing: [0, 5, 2], color: '#7a2f2a' },
  { name: 'Jackpot Sunrise', ing: [1, 6, 5], color: '#ff8a5c' },
  { name: 'Card Shark', ing: [1, 4, 7], color: '#9fe0c0' },
  { name: 'House Edge', ing: [0, 6, 7], color: '#e89a4a' },
  { name: 'Cold Deck', ing: [2, 3, 7], color: '#5a3a22' },
  { name: 'Hot Streak', ing: [0, 5, 6], color: '#e8603a' },
  { name: 'Pit Boss', ing: [1, 2, 3], color: '#6a4a2a' },
];

/** How long the ticket stays readable before you have to work from memory. */
export const TICKET_MS = 3200;
/** The pour needle sweeps up and down the glass once per this many ms. */
export const POUR_PERIOD_MS = 1300;
/** The fill line: the band of the glass (0 = empty, 1 = brim) that counts as a perfect pour. */
export const POUR_ZONE: [number, number] = [0.7, 0.86];
/** A drink left this long goes warm and earns nothing. */
export const ORDER_EXPIRE_MS = 75_000;
/** Seconds allowed per pixel of walking for the "fast" bonus, plus a head start. */
export const PAR_MS_PER_PX = 26;
export const PAR_BASE_MS = 6000;
export const TIP_BASE = 3;
export const TIP_QUALITY = 8;
export const TIP_FAST = 3;

/** Where the needle is (0..1) after `ms` of pouring. */
export function pourLevel(ms: number): number {
  const f = (ms / POUR_PERIOD_MS) % 2;
  return f <= 1 ? f : 2 - f;
}
/** 1 = on the line, 0.5 = close, 0 = short or spilled. */
export function pourScore(level: number): number {
  const [lo, hi] = POUR_ZONE;
  if (level >= lo && level <= hi) return 1;
  const pad = (hi - lo) * 0.75;
  return level >= lo - pad && level <= hi + pad ? 0.5 : 0;
}
/** How good the drink is, 0..1: mostly the right ingredients, partly the pour. */
export function drinkQuality(drink: number, picked: number[], level: number): number {
  const want = DRINKS[drink].ing as readonly number[];
  const got = [...new Set(picked)].slice(0, 3);
  const right = got.filter((i) => want.includes(i)).length;
  return (right / 3) * 0.65 + pourScore(level) * 0.35;
}
export function tipFor(quality: number, fast: boolean): number {
  return Math.round(TIP_BASE + TIP_QUALITY * quality) + (fast ? TIP_FAST : 0);
}
export function qualityWord(q: number): string {
  return q >= 0.99 ? 'Perfect' : q >= 0.75 ? 'Good' : q >= 0.4 ? 'Drinkable' : 'Awful';
}

/** The bar counter's footprint in world pixels. */
export const barRect = (() => {
  const o = objects.find((x) => x.type === 'bar')!;
  return { x0: o.x * TILE, y0: o.y * TILE, x1: (o.x + o.w) * TILE, y1: (o.y + o.h) * TILE };
})();
export function barDistance(x: number, y: number): number {
  const dx = Math.max(barRect.x0 - x, 0, x - barRect.x1);
  const dy = Math.max(barRect.y0 - y, 0, y - barRect.y1);
  return Math.hypot(dx, dy);
}
const barMid = { x: (barRect.x0 + barRect.x1) / 2, y: barRect.y1 };
export const stationMid = (st: Station) => ({ x: (st.x0 + st.x1) / 2, y: (st.y0 + st.y1) / 2 });
/** Tables far enough from the bar to be worth a walk. */
export const deliverySpots: number[] = stations.filter((st) => Math.hypot(stationMid(st).x - barMid.x, stationMid(st).y - barMid.y) > 150).map((st) => st.id);
/** Time allowed for the fast bonus when walking from the bar to this table. */
export function parMs(dest: number): number {
  const m = stationMid(stations[dest]);
  return PAR_BASE_MS + Math.hypot(m.x - barMid.x, m.y - barMid.y) * PAR_MS_PER_PX;
}
