// The casino layout. Built once, deterministically, and shared by the client
// (drawing + local collision) and the server (movement validation, NPCs).

import { TILE } from './config';
import type { GameKind } from './games';

export const MAP_W = 120;
export const MAP_H = 100;

export const T = {
  VOID: 0,
  WALL: 1,
  CARPET: 2, // main gaming floor
  GOLD: 3, // high-limit salon
  WOOD: 4, // bar & lounge
  MARBLE: 5, // lobby, elevator lobby
  STAFF: 6,
  SHOP: 7,
  SIDEWALK: 8,
  ROAD: 9,
  GRASS: 10,
  MAT: 11,
  HALL: 12, // sportsbook
  PATH: 13, // the carpet walkway that leads you around the floor
  ARCADE: 14, // slot arcade
  BACK: 15, // behind the bar (staff side)
  ALLEY: 16,
  FELT: 17, // poker room
} as const;

/** Floors that wandering NPCs are happy to stand on. */
export const NPC_TILES: ReadonlySet<number> = new Set([T.CARPET, T.PATH, T.MARBLE, T.WOOD, T.ARCADE, T.HALL, T.FELT, T.SIDEWALK]);

export type ObjType =
  // things you will play at
  | 'slot' | 'blackjack' | 'roulette' | 'craps' | 'poker' | 'wheel' | 'plinko' | 'booth' | 'kiosk' | 'tvwall' | 'armtable' | 'podium'
  // decoration and furniture
  | 'plant' | 'palm' | 'pillar' | 'statue' | 'trash' | 'lounge' | 'bar' | 'shelf' | 'stage' | 'fountain' | 'rope' | 'bench'
  | 'counter' | 'cage' | 'atm' | 'showcar' | 'lamp' | 'car' | 'elevator' | 'lockers';

export interface MapObj {
  type: ObjType;
  /** top-left tile of the footprint */
  x: number;
  y: number;
  w: number;
  h: number;
  /** index among objects of the same type (used for trash can ids, art variants) */
  n: number;
}

export interface Sign {
  text: string;
  /** centre, in tiles */
  x: number;
  y: number;
  color: string;
  big?: boolean;
  /** woven into the carpet (drawn under characters) instead of hung on a wall */
  floor?: boolean;
}

export interface Light {
  /** centre, in tiles */
  x: number;
  y: number;
  color: number;
  size: number;
}

export interface StaticNpc {
  key: 'gus' | 'bouncer';
  name: string;
  x: number;
  y: number;
  seed: number;
}

export const tiles = new Uint8Array(MAP_W * MAP_H);
export const solid = new Uint8Array(MAP_W * MAP_H);
export const objects: MapObj[] = [];
export const signs: Sign[] = [];
export const lights: Light[] = [];
/** Layout mistakes found while building (should always be empty). */
export const mapErrors: string[] = [];

const counts: Record<string, number> = {};

function rect(x0: number, y0: number, x1: number, y1: number, t: number, onlyOn?: number) {
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const i = y * MAP_W + x;
      if (onlyOn === undefined || tiles[i] === onlyOn) tiles[i] = t;
    }
}

function ell(cx: number, cy: number, rx: number, ry: number, t: number, onlyOn?: number) {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      if (dx * dx + dy * dy > 1) continue;
      const i = y * MAP_W + x;
      if (onlyOn === undefined || tiles[i] === onlyOn) tiles[i] = t;
    }
}

function obj(type: ObjType, x: number, y: number, w = 1, h = 1, isSolid = true) {
  const n = counts[type] ?? 0;
  counts[type] = n + 1;
  objects.push({ type, x, y, w, h, n });
  for (let yy = y; yy < y + h; yy++)
    for (let xx = x; xx < x + w; xx++) {
      const i = yy * MAP_W + xx;
      if (isSolid) {
        if (tiles[i] === T.VOID || tiles[i] === T.WALL) mapErrors.push(`${type} at ${xx},${yy} is not on a floor`);
        if (solid[i] === 2) mapErrors.push(`${type} at ${xx},${yy} overlaps another object`);
        solid[i] = 2;
      } else if (tiles[i] !== T.WALL) mapErrors.push(`wall-mounted ${type} at ${xx},${yy} is not on a wall`);
    }
}

function light(x: number, y: number, color = 0xffe9a8, size = 1) {
  lights.push({ x, y, color, size });
}

// The layout borrows from how real casino floors are planned: a grand lobby
// with a centrepiece, a table pit in the middle of the floor ringed by a
// walkway, slots in small clusters rather than long rows, the bar and the
// sportsbook as wings with sightlines to the floor, a secluded high-limit
// room, and the elevators at the far end so you cross the floor to reach them.
function build() {
  // ---- outside: street along the south, service alley up the east side ----
  rect(0, 88, MAP_W - 1, 91, T.SIDEWALK);
  rect(0, 92, MAP_W - 1, 97, T.ROAD);
  rect(0, 98, MAP_W - 1, 99, T.GRASS);
  rect(111, 58, 115, 87, T.ALLEY);

  // ---- main gaming floor: one big oval ----
  ell(60, 44, 30, 17, T.CARPET);

  // ---- grand lobby (south), opening straight onto the floor ----
  ell(60, 72, 13, 9, T.MARBLE);
  rect(53, 59, 67, 65, T.MARBLE);
  rect(56, 79, 63, 86, T.MARBLE);
  rect(57, 84, 62, 87, T.MAT); // front doors

  // ---- slot arcade (west): three rooms that wind away from the floor ----
  ell(22, 46, 9, 7, T.ARCADE);
  rect(28, 42, 33, 47, T.ARCADE);
  ell(15, 34, 7, 8, T.ARCADE);
  rect(13, 38, 18, 44, T.ARCADE);
  ell(20, 22, 9, 6, T.ARCADE);
  rect(29, 21, 33, 23, T.ARCADE); // back way into the lounge

  // ---- bar & lounge (north-west): L-shaped ----
  rect(34, 8, 56, 19, T.WOOD);
  rect(34, 19, 43, 27, T.WOOD);
  rect(38, 27, 43, 32, T.WOOD);
  rect(36, 8, 54, 9, T.BACK);

  // ---- elevator lobby (north) ----
  rect(59, 12, 69, 20, T.MARBLE);
  rect(62, 20, 66, 28, T.MARBLE);

  // ---- high-limit salon (north-east), up a narrow roped corridor ----
  ell(92, 17, 11, 7, T.GOLD);
  rect(83, 21, 84, 33, T.GOLD);

  // ---- sportsbook (east) ----
  rect(93, 36, 108, 52, T.HALL);
  rect(96, 52, 106, 55, T.HALL);
  rect(89, 41, 93, 47, T.HALL);

  // ---- poker room (south-west) ----
  ell(30, 64, 8, 6, T.FELT);
  rect(36, 53, 40, 60, T.FELT);

  // ---- shop & cashier (south-east), staff room behind it ----
  rect(78, 64, 92, 76, T.SHOP);
  rect(80, 54, 85, 64, T.SHOP);
  rect(73, 70, 78, 73, T.MARBLE);
  rect(97, 64, 106, 74, T.STAFF);
  rect(93, 68, 96, 69, T.STAFF);
  rect(107, 69, 110, 70, T.STAFF); // side door to the alley

  // ---- the walkway: a ring around the pit with a spoke to every wing ----
  for (let y = 26; y <= 62; y++)
    for (let x = 28; x <= 92; x++) {
      const e = ((x - 60) / 17) ** 2 + ((y - 44) / 10) ** 2;
      if (e >= 0.82 && e <= 1.3 && tiles[y * MAP_W + x] === T.CARPET) tiles[y * MAP_W + x] = T.PATH;
    }
  rect(58, 52, 62, 60, T.PATH, T.CARPET); // to the lobby
  rect(30, 43, 44, 45, T.PATH, T.CARPET); // to the arcade
  rect(76, 43, 90, 45, T.PATH, T.CARPET); // to the sportsbook
  rect(63, 27, 65, 35, T.PATH, T.CARPET); // to the elevators
  rect(40, 31, 42, 38, T.PATH, T.CARPET); // to the lounge
  rect(83, 33, 84, 39, T.PATH, T.CARPET); // to the high-limit corridor
  rect(79, 38, 84, 39, T.PATH, T.CARPET);
  rect(37, 50, 46, 51, T.PATH, T.CARPET); // to the poker room
  rect(37, 50, 39, 54, T.PATH, T.CARPET);
  rect(74, 50, 83, 51, T.PATH, T.CARPET); // to the shop
  rect(81, 50, 83, 56, T.PATH, T.CARPET);

  // ---- walls: every empty tile that touches a floor becomes wall ----
  const isFloor = (x: number, y: number) => x >= 0 && y >= 0 && x < MAP_W && y < MAP_H && tiles[y * MAP_W + x] > T.WALL;
  const walls: number[] = [];
  for (let y = 0; y < MAP_H; y++)
    for (let x = 0; x < MAP_W; x++) {
      if (tiles[y * MAP_W + x] !== T.VOID) continue;
      let touch = false;
      for (let dy = -1; dy <= 1 && !touch; dy++) for (let dx = -1; dx <= 1; dx++) if (isFloor(x + dx, y + dy)) touch = true;
      if (touch) walls.push(y * MAP_W + x);
    }
  for (const i of walls) tiles[i] = T.WALL;
  for (let i = 0; i < tiles.length; i++) if (tiles[i] === T.VOID || tiles[i] === T.WALL) solid[i] = 1;

  // ================= things to play at (small footprints) =================

  // table pit, arranged in a ring with the pit boss in the middle
  obj('roulette', 58, 37, 4, 2);
  obj('blackjack', 66, 39, 3, 2);
  obj('craps', 69, 43, 4, 2);
  obj('blackjack', 66, 48, 3, 2);
  obj('roulette', 58, 50, 4, 2);
  obj('blackjack', 51, 48, 3, 2);
  obj('blackjack', 47, 43, 3, 2);
  obj('blackjack', 51, 39, 3, 2);
  obj('podium', 59, 44, 2, 1);

  // slot clusters dotted around the floor (three machines each)
  for (const [x, y] of [[35, 39], [34, 48], [44, 33], [49, 30], [69, 30], [74, 33], [84, 41], [85, 48], [71, 57], [46, 56]])
    for (let i = 0; i < 3; i++) obj('slot', x + i, y);

  // slot arcade: machines, a prize wheel, plinko, a ticket booth, video terminals
  for (const [x, y] of [[21, 41], [20, 50], [17, 31], [14, 21], [23, 23]]) for (let i = 0; i < 3; i++) obj('slot', x + i, y);
  obj('booth', 15, 48, 2, 1);
  obj('plinko', 11, 33, 2, 1);
  obj('kiosk', 10, 37);
  obj('kiosk', 11, 37);
  obj('wheel', 19, 19, 2, 1);
  obj('booth', 24, 18, 2, 1);

  // sportsbook: the races play on the TV wall; you bet at the terminals
  obj('tvwall', 96, 35, 10, 1, false);
  obj('kiosk', 108, 40);
  obj('kiosk', 108, 43);
  obj('kiosk', 108, 46);
  obj('armtable', 100, 53, 2, 1);

  // poker room
  obj('poker', 26, 62, 3, 2);
  obj('poker', 31, 66, 3, 2);

  // high-limit salon (roped off for now)
  obj('rope', 83, 27, 2, 1);
  obj('blackjack', 86, 14, 3, 2);
  obj('roulette', 91, 19, 4, 2);
  obj('blackjack', 96, 14, 3, 2);
  obj('podium', 91, 12, 2, 1);

  // ====================== furniture and decoration ======================

  // bar & lounge
  obj('shelf', 37, 7, 17, 1, false);
  obj('bar', 37, 10, 17, 1);
  obj('stage', 35, 14, 5, 2);
  for (const [x, y] of [[43, 13], [47, 15], [51, 13], [54, 16], [44, 17], [50, 18], [36, 21], [41, 23], [36, 25]]) obj('lounge', x, y);
  obj('plant', 34, 12);
  obj('plant', 56, 12);

  // elevator lobby
  for (const x of [60, 63, 66]) obj('elevator', x, 11, 2, 1, false);
  obj('palm', 59, 13);
  obj('palm', 69, 13);
  obj('bench', 60, 18, 2, 1);
  obj('bench', 67, 18, 2, 1);

  // lobby: fountain centrepiece, players desk, cash machines
  obj('fountain', 58, 71, 4, 3);
  obj('counter', 50, 68, 4, 1);
  obj('atm', 68, 67);
  obj('atm', 69, 67);
  obj('palm', 52, 76);
  obj('palm', 67, 76);
  obj('bench', 50, 73, 2, 1);
  obj('bench', 68, 73, 2, 1);
  obj('statue', 54, 60);
  obj('statue', 66, 60);
  obj('palm', 56, 80);
  obj('palm', 63, 80);

  // the floor itself: columns around the walkway, a prize car, greenery
  for (const [x, y] of [[80, 49], [68, 56], [52, 56], [40, 48], [40, 40], [52, 32], [68, 32], [80, 40]]) obj('pillar', x, y);
  obj('showcar', 63, 54, 4, 2);
  obj('statue', 56, 55);
  for (const [x, y] of [[33, 41], [33, 46], [87, 46], [56, 28], [45, 53], [75, 54], [47, 36], [73, 37], [62, 30]]) obj('plant', x, y);

  // slot arcade greenery
  obj('plant', 27, 51);
  obj('plant', 9, 30);
  obj('plant', 27, 24);

  // sportsbook seating
  for (const [x, y] of [[97, 40], [101, 40], [97, 43], [101, 43], [97, 46], [101, 46]]) obj('bench', x, y, 2, 1);
  obj('plant', 94, 37);
  obj('plant', 107, 51);

  // poker room
  obj('plant', 24, 61);
  obj('lounge', 34, 62);

  // shop, cashier cage, staff room
  obj('cage', 87, 65, 5, 1);
  obj('counter', 81, 74, 8, 1);
  obj('plant', 79, 76);
  obj('statue', 80, 59);
  obj('statue', 85, 59);
  obj('lockers', 98, 63, 8, 1, false);
  obj('bench', 100, 68, 2, 1);

  // ---- trash cans (ids are their order here) ----
  for (const [x, y] of [
    [44, 41], [76, 47], [57, 29], [64, 61], [48, 72], [72, 72], [27, 48], [12, 29], [27, 20], [55, 18],
    [94, 51], [78, 65], [24, 67], [30, 89], [52, 89], [68, 89], [90, 89], [114, 62], [112, 75], [114, 82],
  ])
    obj('trash', x, y);

  // ---- street ----
  for (const x of [14, 34, 44, 76, 86, 104]) obj('lamp', x, 88);
  for (const [x, y] of [[12, 93], [40, 95], [78, 93], [100, 95]]) obj('car', x, y, 4, 2);
  obj('bench', 22, 89, 2, 1);
  obj('bench', 96, 89, 2, 1);

  // ---- signs ----
  signs.push(
    { text: 'GAMBA', x: 50, y: 87, color: '#ffd84a', big: true },
    { text: 'CASINO', x: 70, y: 87, color: '#ff7ab8', big: true },
    { text: 'ARCADE', x: 22.5, y: 46.6, color: '#7fe3ff', floor: true },
    { text: 'TABLES', x: 60, y: 46.8, color: '#ffe9a8', floor: true },
    { text: 'BAR & LOUNGE', x: 47, y: 20.6, color: '#ffe9a8', floor: true },
    { text: 'ELEVATORS', x: 64, y: 16, color: '#8a7a5c', floor: true },
    { text: 'HIGH LIMIT', x: 92, y: 22.2, color: '#f2c94c', floor: true },
    { text: 'SPORTSBOOK', x: 100.5, y: 49.6, color: '#7fe3ff', floor: true },
    { text: 'POKER', x: 30, y: 60, color: '#c8ffb0', floor: true },
    { text: 'SHOP', x: 85, y: 70.5, color: '#ffe9a8', floor: true },
    { text: 'STAFF', x: 101.5, y: 71.5, color: '#ffffff', floor: true },
  );

  // ---- pools of light on the floor ----
  light(60, 45, 0xffe9a8, 2.6); // chandelier over the pit
  for (const [x, y] of [[44, 44], [76, 44], [60, 31], [60, 57], [47, 34], [73, 34], [47, 54], [73, 54]]) light(x, y, 0xffe0a0, 1.5);
  light(60, 72, 0xfff2d0, 2.4); // lobby
  light(22, 46, 0xff7ab8, 2); // arcade neon
  light(15, 34, 0x7fe3ff, 2);
  light(20, 22, 0xb98cff, 2);
  light(45, 15, 0xffc878, 2.2); // lounge
  light(37, 15, 0xff9ad5, 1.4); // stage
  light(92, 17, 0xf2c94c, 2.4); // high limit
  light(101, 38, 0x7fe3ff, 2.2); // glow of the TV wall
  light(30, 64, 0xc8ffb0, 1.8); // poker
  light(64, 16, 0xfff2d0, 1.6);
  light(85, 70, 0xffe9a8, 1.8);
}

build();

export const trashCans: MapObj[] = objects.filter((o) => o.type === 'trash');
/** Somewhere you can walk up to and play a game. Several stations can share one table (the sportsbook). */
export interface Station {
  id: number;
  game: GameKind;
  /** which table this station opens, e.g. "blackjack:2" */
  table: string;
  /** footprint in world pixels */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const STATION_TYPES: Partial<Record<ObjType, GameKind>> = {
  roulette: 'roulette', blackjack: 'blackjack', craps: 'craps', poker: 'poker', wheel: 'wheel', plinko: 'plinko', armtable: 'arm', tvwall: 'race',
};
export const stations: Station[] = [];
{
  const n: Record<string, number> = {};
  for (const o of objects) {
    let game = STATION_TYPES[o.type];
    if (o.type === 'kiosk' && o.x > 100) game = 'race'; // the sportsbook betting terminals
    if (!game) continue;
    if (tiles[o.y * MAP_W + o.x] === T.GOLD || tiles[(o.y + 1) * MAP_W + o.x] === T.GOLD) continue; // high-limit room: later
    const index = game === 'race' ? 0 : (n[game] = (n[game] ?? -1) + 1);
    stations.push({ id: stations.length, game, table: `${game}:${index}`, x0: o.x * TILE, y0: o.y * TILE, x1: (o.x + o.w) * TILE, y1: (o.y + o.h) * TILE });
  }
}
/** Distance from a point to a station's footprint (0 if inside). */
export function stationDistance(st: Station, x: number, y: number): number {
  const dx = Math.max(st.x0 - x, 0, x - st.x1);
  const dy = Math.max(st.y0 - y, 0, y - st.y1);
  return Math.hypot(dx, dy);
}

/** Slot machines, in a fixed order both sides agree on. */
export const slotMachines: MapObj[] = objects.filter((o) => o.type === 'slot');

/** Where new characters appear: just inside the front doors. */
export const SPAWN = { x: 60 * TILE, y: 77 * TILE + 8 };

export const staticNpcs: StaticNpc[] = [
  { key: 'gus', name: 'Gus', x: 107 * TILE + 8, y: 89 * TILE + 13, seed: 9001 },
  { key: 'bouncer', name: 'Bouncer', x: 82 * TILE + 8, y: 34 * TILE + 13, seed: 9002 },
];
// NPCs that stand still also block their tile.
for (const n of staticNpcs) solid[Math.floor((n.y - 4) / TILE) * MAP_W + Math.floor(n.x / TILE)] = 3;

export function tileAt(tx: number, ty: number): number {
  if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) return T.VOID;
  return tiles[ty * MAP_W + tx];
}

export function solidAt(tx: number, ty: number): boolean {
  if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) return true;
  return solid[ty * MAP_W + tx] !== 0;
}

// A character's position is the point between its feet. Its collision box is
// 10 wide and 6 tall, sitting on that point.
const HB_HALF_W = 5;
const HB_H = 6;

/** Would a character standing at world position (px, py) overlap something solid? */
export function blocked(px: number, py: number): boolean {
  const x0 = Math.floor((px - HB_HALF_W) / TILE);
  const x1 = Math.floor((px + HB_HALF_W - 0.01) / TILE);
  const y0 = Math.floor((py - HB_H) / TILE);
  const y1 = Math.floor((py - 0.01) / TILE);
  return solidAt(x0, y0) || solidAt(x1, y0) || solidAt(x0, y1) || solidAt(x1, y1);
}

/** Is the straight path between two points free? (Used for NPC strolling.) */
export function lineClear(x0: number, y0: number, x1: number, y1: number): boolean {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(dist / 4));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (blocked(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)) return false;
  }
  return true;
}

export function objCenter(o: MapObj): { x: number; y: number } {
  return { x: (o.x + o.w / 2) * TILE, y: (o.y + o.h / 2) * TILE };
}

/** Small deterministic RNG (mulberry32) for anything both sides must agree on. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
