// All artwork is drawn in code, pixel by pixel, at startup. Every picture is a
// plain canvas, so swapping in hand-drawn sprite sheets later means replacing
// the functions in this file and nothing else.

import { TILE } from '../../shared/config';
import { MAP_H, MAP_W, T, objects, rng, tileAt, type MapObj } from '../../shared/map';

type Ctx = CanvasRenderingContext2D;

const INK = '#241a2b';

function mk(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
}

function R(c: Ctx, x: number, y: number, w: number, h: number, col: string) {
  c.fillStyle = col;
  c.fillRect(x, y, w, h);
}

function ellipse(c: Ctx, cx: number, cy: number, rx: number, ry: number, col: string) {
  c.fillStyle = col;
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      if (dx * dx + dy * dy <= 1) c.fillRect(x, y, 1, 1);
    }
  }
}

/** Mix a hex colour toward white (f > 0) or black (f < 0). */
function shade(hexCol: string, f: number): string {
  const n = parseInt(hexCol.slice(1), 16);
  const ch = (v: number) => {
    const t = f < 0 ? 0 : 255;
    return Math.max(0, Math.min(255, Math.round(v + (t - v) * Math.abs(f))));
  };
  const r = ch((n >> 16) & 255);
  const g = ch((n >> 8) & 255);
  const b = ch(n & 255);
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
}

/** Darken the sprite's own edge pixels (objects fill their canvas, so the outline goes inside). */
function innerOutline(c: Ctx, w: number, h: number, col = INK) {
  const img = c.getImageData(0, 0, w, h);
  const d = img.data;
  const solidPx = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && d[(y * w + x) * 4 + 3] > 0;
  const edge: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (solidPx(x, y) && !(solidPx(x - 1, y) && solidPx(x + 1, y) && solidPx(x, y - 1) && solidPx(x, y + 1))) edge.push(y * w + x);
  c.fillStyle = col;
  for (const i of edge) c.fillRect(i % w, Math.floor(i / w), 1, 1);
}

/** Add a 1px outline around the sprite (needs a transparent margin). */
function outerOutline(c: Ctx, x0: number, y0: number, w: number, h: number, col = INK) {
  const img = c.getImageData(x0, y0, w, h);
  const d = img.data;
  const solidPx = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && d[(y * w + x) * 4 + 3] > 0;
  c.fillStyle = col;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (!solidPx(x, y) && (solidPx(x - 1, y) || solidPx(x + 1, y) || solidPx(x, y - 1) || solidPx(x, y + 1))) c.fillRect(x0 + x, y0 + y, 1, 1);
}

// ------------------------------------------------------------------ tiles

function speckle(c: Ctx, r: () => number, col: string, n: number) {
  c.fillStyle = col;
  for (let i = 0; i < n; i++) c.fillRect(Math.floor(r() * 16), Math.floor(r() * 16), 1, 1);
}

function carpetTile(base: string, line: string, motif: string, seed: number): HTMLCanvasElement {
  const [cv, c] = mk(16, 16);
  const r = rng(seed);
  R(c, 0, 0, 16, 16, base);
  speckle(c, r, shade(base, -0.12), 14);
  speckle(c, r, shade(base, 0.06), 8);
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      const d = Math.abs(x - 7.5) + Math.abs(y - 7.5);
      if (d === 8) R(c, x, y, 1, 1, line);
      else if (d <= 1) R(c, x, y, 1, 1, motif);
    }
  R(c, 0, 0, 1, 1, motif);
  R(c, 15, 0, 1, 1, motif);
  R(c, 0, 15, 1, 1, motif);
  R(c, 15, 15, 1, 1, motif);
  return cv;
}

function bevelTile(base: string, seed: number, veins = false): HTMLCanvasElement {
  const [cv, c] = mk(16, 16);
  const r = rng(seed);
  R(c, 0, 0, 16, 16, base);
  speckle(c, r, shade(base, -0.06), 10);
  if (veins) {
    let x = Math.floor(r() * 10);
    for (let y = 2; y < 14; y++) {
      if (r() < 0.6) x += r() < 0.5 ? 1 : 0;
      R(c, x, y, 1, 1, shade(base, -0.13));
    }
  }
  R(c, 0, 0, 16, 1, shade(base, 0.25));
  R(c, 0, 0, 1, 16, shade(base, 0.25));
  R(c, 0, 15, 16, 1, shade(base, -0.2));
  R(c, 15, 0, 1, 16, shade(base, -0.2));
  return cv;
}

function woodTile(seed: number): HTMLCanvasElement {
  const [cv, c] = mk(16, 16);
  const r = rng(seed);
  for (let p = 0; p < 4; p++) {
    const col = shade('#8f5d36', (r() - 0.5) * 0.14);
    R(c, 0, p * 4, 16, 4, col);
    R(c, 0, p * 4 + 3, 16, 1, '#6a4124');
    R(c, p % 2 ? 4 : 12, p * 4, 1, 3, '#6a4124');
    R(c, Math.floor(r() * 14), p * 4 + 1, 2, 1, shade(col, -0.1));
  }
  return cv;
}

function dotTile(base: string, dot: string, seed: number): HTMLCanvasElement {
  const [cv, c] = mk(16, 16);
  R(c, 0, 0, 16, 16, base);
  speckle(c, rng(seed), shade(base, -0.1), 12);
  for (const [x, y] of [[3, 3], [11, 11]]) {
    R(c, x, y, 2, 2, dot);
    R(c, x, y, 1, 1, shade(dot, 0.3));
  }
  R(c, 11, 3, 1, 1, shade(base, 0.15));
  R(c, 3, 11, 1, 1, shade(base, 0.15));
  return cv;
}

function roughTile(base: string, seed: number, kind: 'road' | 'grass' | 'void'): HTMLCanvasElement {
  const [cv, c] = mk(16, 16);
  const r = rng(seed);
  R(c, 0, 0, 16, 16, base);
  speckle(c, r, shade(base, -0.15), 16);
  speckle(c, r, shade(base, 0.1), 10);
  if (kind === 'grass')
    for (let i = 0; i < 4; i++) {
      const x = Math.floor(r() * 14);
      const y = 2 + Math.floor(r() * 12);
      R(c, x, y, 1, 2, '#57b565');
      R(c, x + 1, y - 1, 1, 2, '#2f7a3d');
    }
  if (kind === 'void') {
    for (let y = 0; y < 16; y += 8) R(c, 0, y + 7, 16, 1, shade(base, -0.25));
    R(c, 7, 0, 1, 7, shade(base, -0.25));
    R(c, 15, 8, 1, 7, shade(base, -0.25));
  }
  return cv;
}

/** The lower 16px of a wall as seen from the room south of it. */
function wallLower(exterior: boolean, seed: number): HTMLCanvasElement {
  const [cv, c] = mk(16, 16);
  if (exterior) {
    R(c, 0, 0, 16, 16, '#6a5878');
    for (let y = 0; y < 16; y += 4) {
      R(c, 0, y + 3, 16, 1, '#4b3d58');
      const off = (y / 4) % 2 ? 0 : 4;
      R(c, off, y, 1, 3, '#4b3d58');
      R(c, off + 8, y, 1, 3, '#4b3d58');
    }
    R(c, 0, 14, 16, 2, '#3a2f45');
  } else {
    R(c, 0, 0, 16, 16, '#74452c');
    R(c, 0, 0, 16, 1, '#d9a441');
    R(c, 0, 1, 16, 1, '#8f5d36');
    R(c, 1, 3, 6, 8, '#82502f');
    R(c, 9, 3, 6, 8, '#82502f');
    R(c, 1, 3, 6, 1, '#97633b');
    R(c, 9, 3, 6, 1, '#97633b');
    R(c, 0, 13, 16, 3, '#3d2418');
    R(c, 0, 13, 16, 1, '#52301f');
  }
  speckle(c, rng(seed), 'rgba(0,0,0,0.08)', 6);
  return cv;
}

/** The upper 16px of that wall. Drawn over the row behind it. */
function wallUpper(exterior: boolean): HTMLCanvasElement {
  const [cv, c] = mk(16, 16);
  if (exterior) {
    R(c, 0, 0, 16, 16, '#6a5878');
    for (let y = 4; y < 16; y += 4) {
      R(c, 0, y + 3, 16, 1, '#4b3d58');
      const off = (y / 4) % 2 ? 0 : 4;
      R(c, off, y, 1, 3, '#4b3d58');
      R(c, off + 8, y, 1, 3, '#4b3d58');
    }
    R(c, 0, 0, 16, 3, '#2c2236');
    R(c, 0, 3, 16, 1, '#ff7ab8');
  } else {
    R(c, 0, 0, 16, 16, '#8c2f4a');
    for (let x = 1; x < 16; x += 4) R(c, x, 3, 2, 13, '#9d3a56');
    R(c, 7, 8, 2, 2, '#d9a441');
    R(c, 0, 0, 16, 3, '#2c2236');
    R(c, 0, 2, 16, 1, '#5a4a6e');
  }
  return cv;
}

function wallTop(seed: number): HTMLCanvasElement {
  const [cv, c] = mk(16, 16);
  R(c, 0, 0, 16, 16, '#3b3049');
  speckle(c, rng(seed), '#332940', 14);
  speckle(c, rng(seed + 1), '#463a57', 8);
  return cv;
}

export interface WallRun {
  /** tile coords of the overlay strip (it sits one row above the wall row) */
  x: number;
  y: number;
  canvas: HTMLCanvasElement;
}

/** Paint the whole floor plan into one big canvas, plus the raised wall strips. */
export function drawGround(): { ground: HTMLCanvasElement; wallRuns: WallRun[] } {
  const V = 3;
  const variants = (make: (i: number) => HTMLCanvasElement) => Array.from({ length: V }, (_, i) => make(i));
  const tilesets: Record<number, HTMLCanvasElement[]> = {
    [T.VOID]: variants((i) => roughTile('#1a1524', 10 + i, 'void')),
    [T.CARPET]: variants((i) => carpetTile('#7a2136', '#5f1629', '#d9a441', 20 + i)),
    [T.GOLD]: variants((i) => carpetTile('#3d2b63', '#2c1d4a', '#f2c94c', 30 + i)),
    [T.WOOD]: variants((i) => woodTile(40 + i)),
    [T.MARBLE]: variants((i) => bevelTile('#e9dfc8', 50 + i, true)),
    [T.STAFF]: variants((i) => bevelTile('#8d949c', 60 + i)),
    [T.SHOP]: variants((i) => dotTile('#2f7f7a', '#f2c94c', 70 + i)),
    [T.SIDEWALK]: variants((i) => bevelTile('#a8a49b', 80 + i)),
    [T.ROAD]: variants((i) => roughTile('#3c3f47', 90 + i, 'road')),
    [T.GRASS]: variants((i) => roughTile('#3e8a4a', 100 + i, 'grass')),
    [T.MAT]: variants((i) => carpetTile('#a8323f', '#8a2531', '#f2c94c', 110 + i)),
    [T.HALL]: variants((i) => dotTile('#27375e', '#d9a441', 120 + i)),
    [T.PATH]: variants((i) => carpetTile('#b07a3c', '#96652f', '#f5e3a8', 160 + i)),
    [T.ARCADE]: variants((i) => carpetTile('#241c4a', '#3a2c78', '#ff7ab8', 170 + i)),
    [T.BACK]: variants((i) => bevelTile('#5a4a42', 180 + i)),
    [T.ALLEY]: variants((i) => roughTile('#4a4650', 190 + i, 'void')),
    [T.FELT]: variants((i) => dotTile('#1f5a45', '#c8ffb0', 200 + i)),
  };
  const marbleDark = variants((i) => bevelTile('#cdbf9f', 55 + i, true));
  const tops = variants((i) => wallTop(130 + i));
  const lowerIn = variants((i) => wallLower(false, 140 + i));
  const lowerOut = variants((i) => wallLower(true, 150 + i));
  const upperIn = wallUpper(false);
  const upperOut = wallUpper(true);

  const [ground, g] = mk(MAP_W * TILE, MAP_H * TILE);
  const r = rng(777);
  const isWall = (x: number, y: number) => tileAt(x, y) === T.WALL;
  const isFace = (x: number, y: number) => isWall(x, y) && !isWall(x, y + 1) && tileAt(x, y + 1) !== T.VOID;
  const isExterior = (x: number, y: number) => tileAt(x, y + 1) === T.SIDEWALK;

  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const t = tileAt(x, y);
      const v = Math.floor(r() * V);
      let img: HTMLCanvasElement;
      if (t === T.WALL) img = isFace(x, y) ? (isExterior(x, y) ? lowerOut : lowerIn)[v] : tops[v];
      else if (t === T.MARBLE && (x + y) % 2) img = marbleDark[v];
      else img = tilesets[t][v];
      g.drawImage(img, x * TILE, y * TILE);
      if (t === T.ROAD) {
        if (y === 79) R(g, x * TILE, y * TILE, 16, 3, '#8e8a82'); // curb
        if (y === 81 && x % 2 === 0) R(g, x * TILE + 2, y * TILE + 14, 12, 2, '#f2c94c'); // lane dashes
      }
    }
  }
  // soft shadow on the floor just south of every wall face
  g.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = 0; y < MAP_H - 1; y++) for (let x = 0; x < MAP_W; x++) if (isFace(x, y)) g.fillRect(x * TILE, (y + 1) * TILE, 16, 3);

  // Raised wall strips: one canvas per unbroken horizontal run.
  const wallRuns: WallRun[] = [];
  for (let y = 1; y < MAP_H; y++) {
    let x = 0;
    while (x < MAP_W) {
      if (!isFace(x, y)) {
        x++;
        continue;
      }
      const x0 = x;
      while (x < MAP_W && isFace(x, y)) x++;
      const [cv, c] = mk((x - x0) * TILE, TILE);
      for (let i = x0; i < x; i++) c.drawImage(isExterior(i, y) ? upperOut : upperIn, (i - x0) * TILE, 0);
      wallRuns.push({ x: x0, y: y - 1, canvas: cv });
    }
  }
  return { ground, wallRuns };
}

// ---------------------------------------------------------------- objects

const SLOT_COLS = ['#c0392b', '#2f6fd0', '#8e44ad', '#1f9d6b'];
const CAR_COLS = ['#d04a3a', '#3a78d0', '#e0b83a', '#5a6270'];
const BOTTLE_COLS = ['#3fae6a', '#b5763a', '#d9d2c4', '#4aa3d9', '#c0392b', '#f2c94c'];

function tableBase(c: Ctx, cx: number, cy: number, rx: number, ry: number, rim: string, felt: string) {
  ellipse(c, cx, cy + 4, rx, ry, shade(rim, -0.4));
  ellipse(c, cx, cy, rx, ry, rim);
  ellipse(c, cx, cy - 0.5, rx - 1, ry - 1, shade(rim, 0.12));
  ellipse(c, cx, cy, rx - 3, ry - 3, felt);
}

function chips(c: Ctx, x: number, y: number, r: () => number) {
  const cols = ['#e74c3c', '#f2c94c', '#3498db', '#ecf0f1', '#2ecc71'];
  for (let i = 0; i < 3; i++) {
    const col = cols[Math.floor(r() * cols.length)];
    R(c, x + i * 3, y, 2, 2, col);
    R(c, x + i * 3, y + 2, 2, 1, shade(col, -0.35));
  }
}

function drawObject(o: MapObj): HTMLCanvasElement {
  const W = o.w * TILE;
  const r = rng(o.n * 131 + o.type.length * 17 + 5);
  switch (o.type) {
    case 'slot': {
      const [cv, c] = mk(16, 30);
      const col = SLOT_COLS[o.n % SLOT_COLS.length];
      R(c, 1, 6, 14, 23, col);
      R(c, 1, 6, 14, 1, shade(col, 0.3));
      R(c, 13, 7, 2, 21, shade(col, -0.25));
      R(c, 1, 27, 14, 2, shade(col, -0.45));
      R(c, 2, 1, 12, 6, '#f2c94c');
      R(c, 3, 2, 10, 4, o.n % 2 ? '#ff5c7a' : '#ff8a3c');
      R(c, 5, 3, 1, 2, '#fff');
      R(c, 8, 3, 1, 2, '#fff');
      R(c, 11, 3, 1, 2, '#fff');
      R(c, 3, 9, 10, 7, '#1b1b2b');
      const sym = ['#e74c3c', '#f2c94c', '#3498db', '#2ecc71', '#9b59b6'];
      for (let i = 0; i < 3; i++) {
        R(c, 4 + i * 3, 10, 2, 5, '#f5f1e6');
        R(c, 4 + i * 3, 12, 2, 2, sym[Math.floor(r() * sym.length)]);
      }
      R(c, 3, 18, 10, 2, '#c9c9d6');
      R(c, 4, 18, 2, 1, '#e74c3c');
      R(c, 7, 18, 2, 1, '#2ecc71');
      R(c, 10, 18, 2, 1, '#3498db');
      R(c, 4, 22, 8, 3, shade(col, -0.5));
      R(c, 5, 23, 2, 1, '#f2c94c');
      innerOutline(c, 16, 30);
      return cv;
    }
    case 'blackjack': {
      const [cv, c] = mk(48, 38);
      tableBase(c, 24, 20, 23, 14, '#7a4a2a', '#1f7a4d');
      ellipse(c, 24, 20, 15, 8, '#248a57');
      ellipse(c, 24, 19, 13, 6, '#1f7a4d');
      R(c, 17, 7, 14, 4, '#3d2418');
      chips(c, 19, 8, r);
      R(c, 28, 8, 2, 2, '#ecf0f1');
      for (const [x, y] of [[7, 21], [14, 27], [23, 29], [31, 27], [38, 21]]) {
        R(c, x, y, 3, 2, '#f5f1e6');
        R(c, x + 1, y, 1, 1, r() < 0.5 ? '#e74c3c' : '#241a2b');
      }
      innerOutline(c, 48, 38);
      return cv;
    }
    case 'roulette': {
      const [cv, c] = mk(64, 38);
      R(c, 1, 12, 62, 24, '#4f2f1a');
      R(c, 1, 8, 62, 24, '#7a4a2a');
      R(c, 2, 8, 60, 1, '#97633b');
      R(c, 4, 10, 56, 19, '#1f7a4d');
      ellipse(c, 14, 19.5, 9, 8, '#5a3520');
      for (let y = 12; y < 28; y++)
        for (let x = 6; x < 23; x++) {
          const dx = x + 0.5 - 14;
          const dy = (y + 0.5 - 19.5) * 1.15;
          const d = Math.hypot(dx, dy);
          if (d < 7 && d > 2.5) {
            const seg = Math.floor(((Math.atan2(dy, dx) + Math.PI) / (Math.PI * 2)) * 12);
            R(c, x, y, 1, 1, seg % 2 ? '#c0392b' : '#22222e');
          } else if (d <= 2.5) R(c, x, y, 1, 1, '#f2c94c');
        }
      R(c, 26, 13, 3, 13, '#2ecc71');
      for (let i = 0; i < 9; i++) for (let j = 0; j < 3; j++) R(c, 30 + i * 3, 13 + j * 4, 2, 3, (i + j) % 2 ? '#c0392b' : '#22222e');
      R(c, 30, 26, 27, 1, '#f5f1e6');
      chips(c, 44, 17, r);
      innerOutline(c, 64, 38);
      return cv;
    }
    case 'craps': {
      const [cv, c] = mk(64, 36);
      R(c, 1, 11, 62, 23, '#4f2f1a');
      R(c, 1, 7, 62, 24, '#7a4a2a');
      R(c, 2, 7, 60, 1, '#97633b');
      R(c, 5, 10, 54, 18, '#1b6a47');
      R(c, 5, 10, 54, 2, '#14523a');
      R(c, 8, 14, 48, 1, '#f5f1e6');
      R(c, 8, 24, 48, 1, '#f5f1e6');
      R(c, 31, 14, 1, 11, '#f5f1e6');
      R(c, 12, 17, 12, 5, '#c0392b');
      R(c, 40, 17, 12, 5, '#c0392b');
      for (const [x, y] of [[27, 17], [34, 20]]) {
        R(c, x, y, 3, 3, '#f5f1e6');
        R(c, x + 1, y + 1, 1, 1, INK);
      }
      innerOutline(c, 64, 36);
      return cv;
    }
    case 'poker': {
      const [cv, c] = mk(48, 38);
      tableBase(c, 24, 20, 23, 14, '#3a2a22', '#2a5ea8');
      ellipse(c, 24, 20, 14, 7, '#2f69b8');
      chips(c, 20, 18, r);
      chips(c, 22, 21, r);
      for (const [x, y] of [[8, 16], [8, 24], [20, 29], [30, 29], [38, 24], [38, 16], [20, 9], [28, 9]]) {
        R(c, x, y, 2, 3, '#f5f1e6');
        R(c, x + 2, y, 1, 3, '#d9d2c4');
      }
      innerOutline(c, 48, 38);
      return cv;
    }
    case 'wheel': {
      const [cv, c] = mk(32, 46);
      R(c, 14, 28, 4, 15, '#6b4a2a');
      R(c, 7, 42, 18, 3, '#4f2f1a');
      const cols = ['#e74c3c', '#f2c94c', '#3498db', '#2ecc71', '#9b59b6', '#ecf0f1', '#e67e22', '#1abc9c'];
      for (let y = 1; y < 32; y++)
        for (let x = 1; x < 31; x++) {
          const dx = x + 0.5 - 16;
          const dy = y + 0.5 - 16;
          const d = Math.hypot(dx, dy);
          if (d > 15) continue;
          if (d > 13.2) R(c, x, y, 1, 1, '#d9a441');
          else if (d < 2.4) R(c, x, y, 1, 1, '#f2c94c');
          else R(c, x, y, 1, 1, cols[Math.floor(((Math.atan2(dy, dx) + Math.PI) / (Math.PI * 2)) * 16) % cols.length]);
        }
      R(c, 15, 0, 2, 4, '#c0392b');
      innerOutline(c, 32, 46);
      return cv;
    }
    case 'plant': {
      const [cv, c] = mk(16, 28);
      R(c, 4, 20, 8, 7, '#b5653a');
      R(c, 3, 19, 10, 2, '#c97a4a');
      R(c, 10, 21, 2, 6, '#8f4a28');
      ellipse(c, 8, 11, 7, 9, '#2f8a4a');
      ellipse(c, 5, 8, 3, 4, '#48b05f');
      ellipse(c, 11, 13, 3, 4, '#1f6a3a');
      ellipse(c, 9, 5, 2, 2, '#62c476');
      R(c, 7, 15, 1, 4, '#1f6a3a');
      innerOutline(c, 16, 28);
      return cv;
    }
    case 'pillar': {
      const [cv, c] = mk(16, 40);
      R(c, 3, 6, 10, 30, '#e6dcc8');
      for (const x of [5, 8, 11]) R(c, x, 7, 1, 28, '#cfc3a8');
      R(c, 12, 6, 1, 30, '#b8ab8e');
      R(c, 1, 2, 14, 4, '#d9a441');
      R(c, 1, 2, 14, 1, '#f2c94c');
      R(c, 1, 35, 14, 4, '#d9a441');
      R(c, 1, 38, 14, 1, '#a87a2a');
      innerOutline(c, 16, 40);
      return cv;
    }
    case 'lounge': {
      const [cv, c] = mk(16, 20);
      R(c, 7, 11, 2, 7, '#5a3a22');
      R(c, 4, 17, 8, 2, '#4a2f1c');
      ellipse(c, 8, 10, 7.5, 4, '#6a4124');
      ellipse(c, 8, 9, 7.5, 4, '#a8713f');
      ellipse(c, 8, 8.5, 5, 2, '#b98248');
      R(c, 7, 5, 2, 3, '#fff2c2');
      R(c, 7, 4, 1, 1, '#ffb347');
      innerOutline(c, 16, 20);
      return cv;
    }
    case 'bar':
    case 'counter': {
      const shop = o.type === 'counter';
      const [cv, c] = mk(W, 24);
      R(c, 0, 1, W, 8, shop ? '#cfe3f2' : '#a8713f');
      R(c, 0, 1, W, 1, shop ? '#f2fbff' : '#c48a52');
      R(c, 0, 9, W, 15, shop ? '#4a3d5c' : '#6f4527');
      for (let x = 0; x < W; x += 16) {
        R(c, x + 2, 11, 12, 10, shop ? '#5a4a6e' : '#82502f');
        R(c, x + 2, 11, 12, 1, shop ? '#6f5c88' : '#97633b');
      }
      R(c, 0, 22, W, 2, shop ? '#2c2236' : '#3d2418');
      for (let x = 5; x < W - 6; x += 7 + Math.floor(r() * 9)) {
        const col = BOTTLE_COLS[Math.floor(r() * BOTTLE_COLS.length)];
        if (shop) {
          R(c, x, 3, 4, 3, col);
          R(c, x, 3, 4, 1, shade(col, 0.35));
        } else if (r() < 0.5) {
          R(c, x, 2, 2, 5, col);
          R(c, x, 0, 1, 2, col);
        } else {
          R(c, x, 3, 3, 4, '#e8f4fa');
          R(c, x, 5, 3, 2, col);
        }
      }
      innerOutline(c, W, 24);
      return cv;
    }
    case 'shelf': {
      const [cv, c] = mk(W, 32);
      R(c, 0, 0, W, 32, '#3d2418');
      R(c, 0, 0, W, 3, '#2c2236');
      R(c, 0, 3, W, 1, '#7fe3ff');
      R(c, 0, 16, W, 2, '#8a5a34');
      R(c, 0, 28, W, 2, '#8a5a34');
      for (const base of [16, 28])
        for (let x = 3; x < W - 4; x += 4 + Math.floor(r() * 3)) {
          const col = BOTTLE_COLS[Math.floor(r() * BOTTLE_COLS.length)];
          const h = 5 + Math.floor(r() * 4);
          R(c, x, base - h, 3, h, col);
          R(c, x + 1, base - h - 2, 1, 2, col);
          R(c, x, base - h, 1, h, shade(col, 0.3));
        }
      R(c, 0, 30, W, 2, '#52301f');
      return cv;
    }
    case 'fountain': {
      const [cv, c] = mk(64, 56);
      ellipse(c, 32, 34, 31, 21, '#8f8775');
      ellipse(c, 32, 31, 31, 21, '#c9c2b4');
      ellipse(c, 32, 30.5, 30, 20, '#ddd6c8');
      ellipse(c, 32, 31, 26, 16, '#3f97cf');
      ellipse(c, 32, 30, 24, 14, '#4aa8de');
      for (let i = 0; i < 26; i++) {
        const a = r() * Math.PI * 2;
        const d = r();
        R(c, Math.round(32 + Math.cos(a) * 21 * d), Math.round(30 + Math.sin(a) * 12 * d), 2, 1, '#9bd8f5');
      }
      for (let i = 0; i < 5; i++) R(c, Math.round(18 + r() * 28), Math.round(24 + r() * 12), 1, 1, '#f2c94c');
      R(c, 29, 16, 6, 16, '#d9d2c4');
      R(c, 33, 16, 2, 16, '#b8b09e');
      ellipse(c, 32, 15, 9, 3, '#c9c2b4');
      ellipse(c, 32, 14.5, 7, 2, '#4aa8de');
      R(c, 31, 4, 2, 10, '#bfe6fa');
      R(c, 29, 6, 1, 5, '#9bd8f5');
      R(c, 34, 6, 1, 5, '#9bd8f5');
      innerOutline(c, 64, 56);
      return cv;
    }
    case 'rope': {
      const [cv, c] = mk(32, 22);
      for (const x of [2, 27]) {
        R(c, x, 5, 3, 14, '#d9a441');
        R(c, x, 5, 1, 14, '#f2c94c');
        R(c, x - 1, 3, 5, 3, '#f2c94c');
        R(c, x - 1, 19, 5, 2, '#a87a2a');
      }
      for (let x = 5; x < 27; x++) R(c, x, 7 + Math.round(4 * Math.sin((Math.PI * (x - 5)) / 21)), 1, 2, '#b3263a');
      innerOutline(c, 32, 22);
      return cv;
    }
    case 'armtable': {
      const [cv, c] = mk(32, 22);
      R(c, 5, 13, 3, 8, '#5a3a22');
      R(c, 24, 13, 3, 8, '#5a3a22');
      R(c, 3, 9, 26, 5, '#6a4124');
      R(c, 3, 7, 26, 4, '#a8713f');
      R(c, 3, 7, 26, 1, '#c48a52');
      R(c, 7, 6, 6, 2, '#c0392b');
      R(c, 19, 6, 6, 2, '#2f6fd0');
      R(c, 15, 5, 2, 3, '#d9d2c4');
      innerOutline(c, 32, 22);
      return cv;
    }
    case 'bench': {
      const [cv, c] = mk(32, 20);
      R(c, 1, 3, 30, 6, '#7a4a2a');
      for (let x = 1; x < 31; x += 6) R(c, x, 3, 1, 6, '#5a3a22');
      R(c, 1, 3, 30, 1, '#97633b');
      R(c, 0, 10, 32, 4, '#a8713f');
      R(c, 0, 13, 32, 1, '#6a4124');
      R(c, 3, 14, 2, 5, '#3a3f4a');
      R(c, 27, 14, 2, 5, '#3a3f4a');
      innerOutline(c, 32, 20);
      return cv;
    }
    case 'lamp': {
      const [cv, c] = mk(16, 44);
      R(c, 7, 11, 2, 30, '#3a3f4a');
      R(c, 5, 40, 6, 3, '#2c3038');
      R(c, 4, 2, 8, 9, '#3a3f4a');
      R(c, 5, 3, 6, 7, '#ffe9a8');
      R(c, 6, 4, 3, 4, '#fff8dc');
      R(c, 3, 1, 10, 2, '#2c3038');
      innerOutline(c, 16, 44);
      return cv;
    }
    case 'car': {
      const [cv, c] = mk(64, 40);
      const col = CAR_COLS[o.n % CAR_COLS.length];
      R(c, 13, 9, 36, 12, col);
      R(c, 2, 19, 60, 13, col);
      R(c, 2, 19, 60, 1, shade(col, 0.3));
      R(c, 13, 9, 36, 1, shade(col, 0.3));
      R(c, 2, 29, 60, 3, shade(col, -0.3));
      R(c, 16, 11, 14, 8, '#bfe3f5');
      R(c, 33, 11, 13, 8, '#bfe3f5');
      R(c, 16, 11, 4, 3, '#e6f6fd');
      R(c, 1, 22, 2, 4, '#fff2a8');
      R(c, 61, 22, 2, 4, '#e74c3c');
      R(c, 28, 24, 4, 1, shade(col, -0.4));
      for (const x of [14, 50]) {
        ellipse(c, x, 32, 6, 6, '#22222e');
        ellipse(c, x, 32, 2.5, 2.5, '#b8bcc6');
      }
      innerOutline(c, 64, 40);
      return cv;
    }
    case 'elevator': {
      const [cv, c] = mk(32, 32);
      R(c, 0, 3, 32, 29, '#d9a441');
      R(c, 0, 3, 32, 1, '#f2c94c');
      R(c, 3, 7, 26, 25, '#aeb8c4');
      R(c, 3, 7, 12, 25, '#bcc6d2');
      R(c, 15, 7, 2, 25, '#55606e');
      R(c, 4, 8, 2, 23, '#d6dee8');
      R(c, 18, 8, 2, 23, '#c6ced8');
      R(c, 12, 0, 8, 3, '#22222e');
      R(c, 13, 1, 2, 1, '#2ecc71');
      R(c, 17, 1, 2, 1, '#e74c3c');
      innerOutline(c, 32, 32);
      return cv;
    }
    case 'lockers': {
      const [cv, c] = mk(W, 32);
      R(c, 0, 2, W, 30, '#4a5562');
      for (let x = 0; x < W; x += 8) {
        const col = ['#6f8fb0', '#7d9cbc', '#6283a4'][Math.floor(r() * 3)];
        R(c, x + 1, 4, 6, 27, col);
        R(c, x + 1, 4, 1, 27, shade(col, 0.25));
        R(c, x + 2, 7, 4, 1, shade(col, -0.35));
        R(c, x + 2, 9, 4, 1, shade(col, -0.35));
        R(c, x + 5, 17, 1, 3, '#d9d2c4');
      }
      innerOutline(c, W, 32);
      return cv;
    }
    case 'tvwall': {
      const [cv, c] = mk(W, 32);
      R(c, 0, 2, W, 30, '#1b1b2b');
      R(c, 0, 2, W, 2, '#3a3f4a');
      // one big race screen in the middle, odds boards either side
      const mid = Math.floor(W / 2);
      R(c, mid - 38, 6, 76, 22, '#3e8a4a');
      R(c, mid - 38, 6, 76, 6, '#7fc8f0');
      R(c, mid - 38, 18, 76, 6, '#c29460');
      R(c, mid - 38, 17, 76, 1, '#f5f1e6');
      for (let i = 0; i < 5; i++) {
        const hx = mid - 30 + i * 13 + Math.floor(r() * 4);
        R(c, hx, 18 + (i % 3), 5, 3, ['#7a4a2a', '#2b1d1a', '#d9d2c4', '#5a3a22', '#b97a52'][i]);
        R(c, hx + 4, 17 + (i % 3), 2, 2, ['#7a4a2a', '#2b1d1a', '#d9d2c4', '#5a3a22', '#b97a52'][i]);
        R(c, hx + 1, 16 + (i % 3), 2, 2, SLOT_COLS[i % 4]);
      }
      for (const x0 of [4, W - 38]) {
        R(c, x0, 6, 34, 22, '#10131f');
        for (let row = 0; row < 5; row++) {
          R(c, x0 + 2, 8 + row * 4, 12, 2, row === 0 ? '#f2c94c' : '#7fe3ff');
          R(c, x0 + 17, 8 + row * 4, 5, 2, '#9bf0a8');
          R(c, x0 + 25, 8 + row * 4, 6, 2, row % 2 ? '#ff6b6b' : '#9bf0a8');
        }
      }
      R(c, 0, 29, W, 3, '#3a3f4a');
      for (let x = 2; x < W; x += 6) R(c, x, 30, 3, 1, x % 12 < 6 ? '#ff7ab8' : '#f2c94c');
      return cv;
    }
    case 'kiosk':
    case 'atm': {
      const atm = o.type === 'atm';
      const [cv, c] = mk(16, 28);
      const body = atm ? '#2f6fd0' : '#55606e';
      R(c, 2, 3, 12, 24, body);
      R(c, 2, 3, 12, 1, shade(body, 0.3));
      R(c, 12, 4, 2, 22, shade(body, -0.25));
      R(c, 3, 5, 9, 8, '#10131f');
      R(c, 4, 6, 7, 6, atm ? '#9bf0a8' : '#7fe3ff');
      R(c, 5, 7, 4, 1, '#ffffff');
      R(c, 5, 9, 5, 1, atm ? '#3fae6a' : '#f2c94c');
      R(c, 4, 15, 7, 4, '#c9c9d6');
      for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) R(c, 5 + i * 2, 16 + j * 2, 1, 1, '#55606e');
      R(c, 4, 21, 7, 2, '#10131f');
      if (!atm) R(c, 5, 1, 6, 2, '#f2c94c');
      R(c, 2, 25, 12, 2, shade(body, -0.45));
      innerOutline(c, 16, 28);
      return cv;
    }
    case 'plinko': {
      const [cv, c] = mk(32, 44);
      R(c, 1, 1, 30, 42, '#c94a9a');
      R(c, 1, 1, 30, 1, '#ff9ad5');
      R(c, 3, 3, 26, 5, '#f2c94c');
      for (let x = 5; x < 28; x += 4) R(c, x, 4, 2, 3, '#c0392b');
      R(c, 3, 9, 26, 24, '#1b1b2b');
      for (let row = 0; row < 6; row++) for (let x = 5 + (row % 2) * 2; x < 28; x += 4) R(c, x, 11 + row * 3, 1, 1, '#f5f1e6');
      R(c, 14, 10, 2, 2, '#f2c94c');
      const cols = ['#e74c3c', '#f2c94c', '#2ecc71', '#3498db', '#2ecc71', '#f2c94c', '#e74c3c'];
      cols.forEach((col, i) => R(c, 4 + i * 3 + (i > 3 ? 3 : 0), 29, 3, 4, col));
      R(c, 3, 34, 26, 8, '#8e3470');
      R(c, 12, 36, 8, 3, '#f2c94c');
      innerOutline(c, 32, 44);
      return cv;
    }
    case 'booth': {
      const [cv, c] = mk(32, 38);
      R(c, 3, 12, 2, 20, '#d9d2c4');
      R(c, 27, 12, 2, 20, '#d9d2c4');
      R(c, 4, 12, 24, 10, '#2c2236');
      for (let x = 7; x < 26; x += 5) {
        R(c, x, 14, 3, 5, ['#f2c94c', '#7fe3ff', '#ff7ab8', '#9bf0a8'][((x - 7) / 5) % 4]);
        R(c, x, 14, 3, 1, '#ffffff');
      }
      const awn = o.n % 2 ? '#2f6fd0' : '#c0392b';
      for (let x = 0; x < 32; x += 4) {
        R(c, x, 3, 4, 8, (x / 4) % 2 ? '#f5f1e6' : awn);
        R(c, x, 11, 4, 2, (x / 4) % 2 ? '#d9d2c4' : shade(awn, -0.3));
      }
      R(c, 0, 2, 32, 2, shade(awn, -0.35));
      R(c, 2, 22, 28, 4, '#a8713f');
      R(c, 2, 22, 28, 1, '#c48a52');
      R(c, 2, 26, 28, 11, '#6f4527');
      R(c, 6, 28, 20, 6, '#f2c94c');
      R(c, 8, 30, 16, 2, '#c0392b');
      innerOutline(c, 32, 38);
      return cv;
    }
    case 'statue': {
      const [cv, c] = mk(16, 36);
      R(c, 3, 26, 10, 9, '#d9d2c4');
      R(c, 2, 25, 12, 2, '#f5f1e6');
      R(c, 2, 33, 12, 2, '#b8b09e');
      R(c, 11, 27, 2, 6, '#b8b09e');
      ellipse(c, 8, 6, 3, 3, '#f2c94c');
      R(c, 5, 9, 6, 9, '#f2c94c');
      R(c, 3, 10, 2, 6, '#f2c94c');
      R(c, 11, 8, 2, 5, '#f2c94c');
      R(c, 12, 4, 2, 5, '#f2c94c');
      R(c, 6, 18, 2, 7, '#f2c94c');
      R(c, 9, 18, 2, 7, '#d9a441');
      R(c, 9, 10, 2, 8, '#d9a441');
      R(c, 6, 5, 1, 2, '#fff2a8');
      R(c, 6, 10, 1, 6, '#fff2a8');
      innerOutline(c, 16, 36);
      return cv;
    }
    case 'palm': {
      const [cv, c] = mk(16, 44);
      R(c, 4, 36, 8, 7, '#d9d2c4');
      R(c, 3, 35, 10, 2, '#f5f1e6');
      R(c, 10, 37, 2, 6, '#b8b09e');
      for (let y = 12; y < 36; y += 3) {
        R(c, 7, y, 2, 3, (y / 3) % 2 ? '#8a5a34' : '#a8713f');
      }
      for (const [dx, dy, len] of [[-1, 0, 7], [1, 0, 7], [-1, 1, 6], [1, 1, 6], [-1, -1, 5], [1, -1, 5]] as const)
        for (let i = 0; i < len; i++) {
          const x = 7 + dx * i + (dx > 0 ? 1 : 0);
          const y = 10 + dy * i + Math.floor((i * i) / 9);
          R(c, x, y, 1, 2, i % 2 ? '#2f8a4a' : '#48b05f');
          R(c, x, y + 2, 1, 1, '#1f6a3a');
        }
      R(c, 6, 5, 4, 6, '#2f8a4a');
      R(c, 7, 3, 2, 3, '#48b05f');
      innerOutline(c, 16, 44);
      return cv;
    }
    case 'podium': {
      const [cv, c] = mk(32, 26);
      R(c, 3, 8, 26, 4, '#a8713f');
      R(c, 3, 8, 26, 1, '#c48a52');
      R(c, 4, 12, 24, 13, '#6f4527');
      R(c, 7, 14, 18, 8, '#82502f');
      R(c, 13, 16, 6, 4, '#d9a441');
      R(c, 23, 2, 2, 6, '#3a3f4a');
      R(c, 21, 1, 6, 3, '#2ecc71');
      R(c, 6, 5, 6, 3, '#f5f1e6');
      R(c, 7, 6, 4, 1, '#55606e');
      innerOutline(c, 32, 26);
      return cv;
    }
    case 'stage': {
      const H = o.h * TILE + 14;
      const [cv, c] = mk(W, H);
      // curtain
      R(c, 0, 0, W, 16, '#8c1f3a');
      for (let x = 0; x < W; x += 5) R(c, x, 0, 2, 16, '#a82a4a');
      R(c, 0, 0, W, 2, '#d9a441');
      // platform
      R(c, 0, 14, W, H - 20, '#b98248');
      for (let x = 0; x < W; x += 8) R(c, x, 14, 1, H - 20, '#96652f');
      R(c, 0, H - 6, W, 6, '#6a4124');
      R(c, 0, H - 6, W, 1, '#d9a441');
      // piano
      R(c, W - 34, 16, 26, 12, '#1b1b2b');
      R(c, W - 34, 16, 26, 2, '#3a3f4a');
      R(c, W - 32, 24, 22, 3, '#f5f1e6');
      for (let x = W - 31; x < W - 11; x += 3) R(c, x, 24, 1, 2, '#1b1b2b');
      R(c, W - 32, 28, 2, 7, '#1b1b2b');
      R(c, W - 12, 28, 2, 7, '#1b1b2b');
      R(c, W - 26, 31, 8, 2, '#8c1f3a');
      // microphone
      R(c, 14, 18, 1, 18, '#c9c9d6');
      R(c, 13, 15, 3, 4, '#55606e');
      R(c, 11, 35, 7, 1, '#55606e');
      innerOutline(c, W, H);
      return cv;
    }
    case 'showcar': {
      const [cv, c] = mk(64, 50);
      ellipse(c, 32, 40, 31, 9, '#a87a2a');
      ellipse(c, 32, 37, 31, 9, '#f2c94c');
      ellipse(c, 32, 36.5, 28, 7, '#fff2a8');
      ellipse(c, 32, 37, 26, 6, '#d9a441');
      const car = drawObject({ type: 'car', x: 0, y: 0, w: 4, h: 2, n: 0 });
      c.drawImage(car, 0, -4);
      innerOutline(c, 64, 50);
      R(c, 22, 2, 20, 6, '#c0392b');
      R(c, 23, 3, 18, 4, '#f5f1e6');
      R(c, 25, 4, 3, 2, '#c0392b');
      R(c, 30, 4, 4, 2, '#c0392b');
      R(c, 36, 4, 3, 2, '#c0392b');
      return cv;
    }
    case 'cage': {
      const [cv, c] = mk(W, 34);
      R(c, 0, 0, W, 3, '#d9a441');
      R(c, 0, 3, W, 16, '#2c2236');
      for (let x = 2; x < W; x += 4) {
        R(c, x, 3, 1, 16, '#f2c94c');
      }
      for (let x = 8; x < W - 8; x += 26) {
        R(c, x, 11, 12, 8, '#10131f');
        R(c, x + 2, 13, 8, 4, '#3fae6a');
      }
      R(c, 0, 19, W, 4, '#a8713f');
      R(c, 0, 19, W, 1, '#c48a52');
      R(c, 0, 23, W, 11, '#6f4527');
      for (let x = 0; x < W; x += 16) R(c, x + 2, 25, 12, 7, '#82502f');
      R(c, Math.floor(W / 2) - 8, 26, 16, 5, '#f2c94c');
      R(c, Math.floor(W / 2) - 5, 27, 2, 3, '#3fae6a');
      R(c, Math.floor(W / 2) - 1, 27, 2, 3, '#3fae6a');
      R(c, Math.floor(W / 2) + 3, 27, 2, 3, '#3fae6a');
      innerOutline(c, W, 34);
      return cv;
    }
    default:
      return trashCan(true);
  }
}

export function trashCan(full: boolean): HTMLCanvasElement {
  const [cv, c] = mk(16, 24);
  R(c, 3, 11, 10, 12, '#7d8794');
  for (const x of [5, 8, 11]) R(c, x, 12, 1, 10, '#626b77');
  R(c, 3, 11, 1, 12, '#9aa5b3');
  R(c, 2, 8, 12, 3, full ? '#55606e' : '#9aa5b3');
  if (!full) R(c, 2, 8, 12, 1, '#b8c2cf');
  R(c, 3, 22, 10, 1, '#4a525c');
  innerOutline(c, 16, 24);
  if (full) {
    // bottle necks poking out of the top (drawn after the outline so they stay colourful)
    R(c, 4, 1, 4, 8, INK);
    R(c, 5, 2, 2, 7, '#3fae6a');
    R(c, 5, 2, 1, 5, '#8fe0aa');
    R(c, 5, 1, 2, 1, '#f5f1e6');
    R(c, 8, 3, 4, 6, INK);
    R(c, 9, 4, 2, 5, '#c98a3a');
    R(c, 9, 4, 1, 3, '#e8b46a');
    R(c, 9, 3, 2, 1, '#f2c94c');
  }
  return cv;
}

export interface ObjectSprite {
  obj: MapObj;
  key: string;
  canvas: HTMLCanvasElement;
}

/** One canvas per distinct-looking object. Identical ones share a key. */
export function drawObjects(): ObjectSprite[] {
  const cache = new Map<string, HTMLCanvasElement>();
  const out: ObjectSprite[] = [];
  for (const o of objects) {
    if (o.type === 'trash') continue; // trash cans swap textures, handled by the scene
    let variant = 0;
    if (o.type === 'slot') variant = o.n % 8;
    else if (o.type === 'car') variant = o.n % 4;
    else if (['blackjack', 'roulette', 'poker', 'craps', 'lockers'].includes(o.type)) variant = o.n % 3;
    else if (o.type === 'booth') variant = o.n % 2;
    const key = `obj_${o.type}_${o.w}_${variant}`;
    let cv = cache.get(key);
    if (!cv) {
      cv = drawObject({ ...o, n: variant });
      cache.set(key, cv);
    }
    out.push({ obj: o, key, canvas: cv });
  }
  return out;
}

// ------------------------------------------------------------- characters

export interface Look {
  skin: string;
  hair: string;
  shirt: string;
  pants: string;
  shoes: string;
  /** 0 short, 1 long, 2 bald */
  hairStyle: number;
  hat?: string;
  beard?: string;
  shades?: boolean;
}

const SKINS = ['#f6d3b3', '#eebb93', '#d99e73', '#b97a52', '#8d5a3a', '#6b4128'];
const HAIRS = ['#2b1d1a', '#4a2f1c', '#7a4a2a', '#c98a3a', '#e8d27a', '#b8402e', '#d9d2c4', '#3a4a8a', '#c94a9a'];
const SHIRTS = ['#e74c3c', '#3498db', '#2ecc71', '#f2c94c', '#9b59b6', '#e67e22', '#1abc9c', '#ecf0f1', '#34495e', '#ff7ab8', '#8e6b3a', '#5dade2'];
const PANTS = ['#2c3e50', '#34495e', '#5a4a3a', '#22222e', '#3a5a8a', '#6b6b78', '#4a2f4a'];

export function lookFromSeed(seed: number): Look {
  const r = rng(seed);
  const pick = <V>(a: V[]) => a[Math.floor(r() * a.length)];
  return {
    skin: pick(SKINS),
    hair: pick(HAIRS),
    shirt: pick(SHIRTS),
    pants: pick(PANTS),
    shoes: pick(['#22222e', '#5a3a22', '#ecf0f1', '#c0392b']),
    hairStyle: r() < 0.08 ? 2 : r() < 0.45 ? 1 : 0,
  };
}

export const SPECIAL_LOOKS: Record<string, Look> = {
  gus: { skin: '#d99e73', hair: '#b8b8c0', shirt: '#5a7a4a', pants: '#5a4a3a', shoes: '#3a2a22', hairStyle: 0, hat: '#b3423a', beard: '#c9c9d2' },
  bouncer: { skin: '#8d5a3a', hair: '#22222e', shirt: '#22222e', pants: '#1a1a24', shoes: '#111118', hairStyle: 2, shades: true },
};

export function nameSeed(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.toLowerCase().charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export const CHAR_W = 18;
export const CHAR_H = 24;

/** dir: 0 down, 1 left, 3 up (right is the mirror of left). frame: 0 stand, 1 & 2 steps. */
function drawChar(c: Ctx, ox: number, oy: number, L: Look, dir: number, frame: number) {
  const P = (x: number, y: number, w: number, h: number, col: string) => R(c, ox + x, oy + y, w, h, col);
  const bob = frame === 0 ? 0 : 1;
  const skinD = shade(L.skin, -0.18);
  const shirtD = shade(L.shirt, -0.25);
  const pantsD = shade(L.pants, -0.2);
  const side = dir === 1;

  // --- legs & shoes ---
  if (!side) {
    const lift = (leg: 0 | 1) => (frame === 1 && leg === 0) || (frame === 2 && leg === 1);
    for (const leg of [0, 1] as const) {
      const x = leg === 0 ? 5 : 9;
      const up = lift(leg) ? 2 : 0;
      P(x, 16, 3, 3 - up, leg === 0 ? L.pants : pantsD);
      P(x, 19 - up, 3, 2, L.shoes);
    }
    P(5, 16, 7, 1, L.pants);
  } else if (frame === 0) {
    P(6, 16, 4, 3, L.pants);
    P(5, 19, 5, 2, L.shoes);
  } else if (frame === 1) {
    P(4, 16, 3, 3, pantsD);
    P(3, 19, 3, 2, L.shoes);
    P(8, 16, 3, 3, L.pants);
    P(8, 19, 4, 2, L.shoes);
    P(5, 16, 5, 1, L.pants);
  } else {
    P(6, 16, 4, 2, L.pants);
    P(5, 18, 2, 2, pantsD);
    P(4, 19, 3, 2, L.shoes);
    P(8, 18, 2, 1, L.pants);
    P(8, 19, 3, 2, L.shoes);
  }

  // --- body & arms ---
  const by = 10 + bob;
  if (!side) {
    P(4, by, 8, 6, L.shirt);
    P(4, by + 5, 8, 1, shirtD);
    const swing = frame === 1 ? 1 : frame === 2 ? -1 : 0;
    P(3, by, 1, 4 + swing, shirtD);
    P(3, by + 4 + swing, 1, 1, L.skin);
    P(12, by, 1, 4 - swing, shirtD);
    P(12, by + 4 - swing, 1, 1, L.skin);
    if (dir === 0) P(7, by, 2, 1, skinD); // collar
  } else {
    P(5, by, 6, 6, L.shirt);
    P(5, by + 5, 6, 1, shirtD);
    const ax = frame === 1 ? 5 : frame === 2 ? 9 : 7;
    P(ax, by + 1, 2, 4, shirtD);
    P(ax, by + 5, 2, 1, L.skin);
  }

  // --- head ---
  const hy = 1 + bob;
  P(4, hy, 8, 9, L.skin);
  P(3, hy + 1, 10, 7, L.skin);
  if (dir === 3) {
    // back of the head
    if (L.hairStyle === 2 && !L.hat) P(4, hy + 7, 8, 1, skinD);
    else {
      P(4, hy, 8, 8, L.hair);
      P(3, hy + 1, 10, L.hairStyle === 1 ? 8 : 6, L.hair);
      P(5, hy + 1, 3, 1, shade(L.hair, 0.25));
    }
  } else {
    if (L.hairStyle !== 2) {
      P(4, hy, 8, 3, L.hair);
      P(3, hy + 1, 10, 2, L.hair);
      P(5, hy + 1, 3, 1, shade(L.hair, 0.25));
      if (side) {
        P(8, hy + 3, 5, L.hairStyle === 1 ? 6 : 3, L.hair);
      } else {
        P(3, hy + 3, 1, L.hairStyle === 1 ? 5 : 2, L.hair);
        P(12, hy + 3, 1, L.hairStyle === 1 ? 5 : 2, L.hair);
      }
    }
    if (side) {
      if (L.shades) P(3, hy + 5, 5, 2, '#111118');
      else P(4, hy + 5, 1, 2, INK);
      if (L.beard) P(3, hy + 7, 5, 2, L.beard);
    } else {
      if (L.shades) P(4, hy + 5, 8, 2, '#111118');
      else {
        P(5, hy + 5, 1, 2, INK);
        P(10, hy + 5, 1, 2, INK);
      }
      P(4, hy + 7, 1, 1, shade(L.skin, -0.08));
      P(11, hy + 7, 1, 1, shade(L.skin, -0.08));
      if (L.beard) {
        P(4, hy + 7, 8, 2, L.beard);
        P(3, hy + 6, 1, 2, L.beard);
        P(12, hy + 6, 1, 2, L.beard);
      }
    }
  }
  if (L.hat) {
    P(3, hy, 10, 3, L.hat);
    P(4, hy - 1, 8, 1, L.hat);
    P(3, hy + 2, 10, 1, shade(L.hat, -0.25));
    P(7, hy - 1, 2, 1, shade(L.hat, 0.35));
  }
}

/** A 3x4 sheet: rows are directions (down, left, right, up), columns are frames. */
export function drawCharSheet(L: Look): HTMLCanvasElement {
  const [cv, c] = mk(CHAR_W * 3, CHAR_H * 4);
  for (let f = 0; f < 3; f++) {
    drawChar(c, f * CHAR_W + 1, 1, L, 0, f);
    drawChar(c, f * CHAR_W + 1, CHAR_H + 1, L, 1, f);
    drawChar(c, f * CHAR_W + 1, CHAR_H * 3 + 1, L, 3, f);
    // right = mirrored left
    const [tmp, t] = mk(CHAR_W, CHAR_H);
    drawChar(t, 1, 1, L, 1, f);
    c.save();
    c.translate(f * CHAR_W + CHAR_W, CHAR_H * 2);
    c.scale(-1, 1);
    c.drawImage(tmp, 0, 0);
    c.restore();
  }
  for (let row = 0; row < 4; row++) for (let f = 0; f < 3; f++) outerOutline(c, f * CHAR_W, row * CHAR_H, CHAR_W, CHAR_H);
  return cv;
}

// ------------------------------------------------------------ small bits

export function drawShadow(): HTMLCanvasElement {
  const [cv, c] = mk(14, 6);
  ellipse(c, 7, 3, 6.5, 2.6, 'rgba(0,0,0,0.28)');
  return cv;
}

export function drawMarker(): HTMLCanvasElement {
  const [cv, c] = mk(9, 9);
  R(c, 2, 1, 5, 3, '#f2c94c');
  for (let i = 0; i < 4; i++) R(c, 1 + i, 4 + i, 7 - i * 2, 1, '#f2c94c');
  R(c, 3, 1, 1, 3, '#fff2a8');
  outerOutlineFull(c, 9, 9);
  return cv;
}

function outerOutlineFull(c: Ctx, w: number, h: number) {
  outerOutline(c, 0, 0, w, h);
}

export function drawSparkle(): HTMLCanvasElement {
  const [cv, c] = mk(7, 7);
  R(c, 3, 0, 1, 7, '#fff8dc');
  R(c, 0, 3, 7, 1, '#fff8dc');
  R(c, 2, 2, 3, 3, '#ffffff');
  return cv;
}

export function drawCoin(): HTMLCanvasElement {
  const [cv, c] = mk(7, 7);
  ellipse(c, 3.5, 3.5, 3, 3, '#f2c94c');
  R(c, 2, 2, 1, 2, '#fff2a8');
  R(c, 4, 3, 1, 2, '#c9962a');
  outerOutlineFull(c, 7, 7);
  return cv;
}

export function drawBottle(): HTMLCanvasElement {
  const [cv, c] = mk(7, 11);
  R(c, 3, 1, 1, 3, '#3fae6a');
  R(c, 3, 1, 1, 1, '#d9d2c4');
  R(c, 2, 4, 3, 6, '#3fae6a');
  R(c, 2, 5, 1, 3, '#7fd69b');
  outerOutlineFull(c, 7, 11);
  return cv;
}

/** Soft warm light pooled under a street lamp. */
export function drawGlow(): HTMLCanvasElement {
  const [cv, c] = mk(96, 96);
  const grad = c.createRadialGradient(48, 48, 2, 48, 48, 48);
  grad.addColorStop(0, 'rgba(255,233,168,0.55)');
  grad.addColorStop(1, 'rgba(255,233,168,0)');
  c.fillStyle = grad;
  c.fillRect(0, 0, 96, 96);
  return cv;
}


/** The six slot machine symbols, 16x16 each, in paytable order. */
export function drawSlotSymbol(i: number): HTMLCanvasElement {
  const [cv, c] = mk(18, 18);
  const o = 1;
  const P = (x: number, y: number, w: number, h: number, col: string) => R(c, x + o, y + o, w, h, col);
  switch (i) {
    case 0: // cherry
      ellipse(c, 5 + o, 11 + o, 3.6, 3.6, '#e23b4a');
      ellipse(c, 11 + o, 12 + o, 3.6, 3.6, '#c0392b');
      P(4, 9, 1, 2, '#ff9aa5');
      P(10, 10, 1, 2, '#ff9aa5');
      for (let k = 0; k < 6; k++) P(6 + k, 7 - k, 1, 2, '#3fae6a');
      for (let k = 0; k < 5; k++) P(11, 4 + k, 1, 1, '#3fae6a');
      P(11, 1, 4, 2, '#48b05f');
      break;
    case 1: // lemon
      ellipse(c, 8 + o, 8 + o, 6.5, 5, '#f2d43c');
      P(1, 7, 2, 2, '#f2d43c');
      P(13, 7, 2, 2, '#f2d43c');
      P(5, 5, 4, 1, '#fff5a8');
      P(4, 6, 2, 2, '#fff5a8');
      P(9, 11, 3, 1, '#c9a91c');
      break;
    case 2: // bell
      P(7, 1, 2, 2, '#d9a441');
      P(5, 3, 6, 3, '#f2c94c');
      P(4, 6, 8, 4, '#f2c94c');
      P(2, 10, 12, 2, '#f2c94c');
      P(2, 12, 12, 1, '#c9962a');
      P(7, 13, 2, 2, '#d9a441');
      P(5, 4, 1, 6, '#fff2a8');
      P(10, 5, 1, 6, '#c9962a');
      break;
    case 3: // bar
      P(1, 4, 14, 8, '#241a2b');
      P(1, 4, 14, 1, '#f2c94c');
      P(1, 11, 14, 1, '#f2c94c');
      // B
      P(3, 6, 1, 4, '#f5f1e6'); P(4, 6, 1, 1, '#f5f1e6'); P(4, 8, 1, 1, '#f5f1e6'); P(4, 9, 1, 1, '#f5f1e6'); P(5, 7, 1, 1, '#f5f1e6'); P(5, 9, 1, 1, '#f5f1e6');
      // A
      P(7, 7, 1, 3, '#f5f1e6'); P(9, 7, 1, 3, '#f5f1e6'); P(8, 6, 1, 1, '#f5f1e6'); P(8, 8, 1, 1, '#f5f1e6');
      // R
      P(11, 6, 1, 4, '#f5f1e6'); P(12, 6, 1, 1, '#f5f1e6'); P(13, 7, 1, 1, '#f5f1e6'); P(12, 8, 1, 1, '#f5f1e6'); P(13, 9, 1, 1, '#f5f1e6');
      break;
    case 4: // seven
      P(3, 2, 10, 3, '#e23b4a');
      P(3, 2, 10, 1, '#ff9aa5');
      P(10, 5, 3, 2, '#e23b4a');
      P(8, 7, 3, 2, '#e23b4a');
      P(7, 9, 3, 2, '#e23b4a');
      P(6, 11, 3, 3, '#c0392b');
      break;
    default: // diamond
      P(4, 2, 8, 2, '#bff3ff');
      P(2, 4, 12, 2, '#7fe3ff');
      for (let k = 0; k < 6; k++) P(2 + k, 6 + k, 12 - k * 2, 1, k < 2 ? '#7fe3ff' : '#3fa9d6');
      P(7, 12, 2, 1, '#2f7fb0');
      P(5, 3, 2, 1, '#ffffff');
      P(4, 5, 1, 2, '#ffffff');
      P(7, 4, 1, 8, '#bff3ff');
  }
  outerOutline(c, 0, 0, 18, 18);
  return cv;
}

const SILKS = ['#e23b4a', '#2f6fd0', '#f2c94c', '#2ecc71', '#b98cff', '#ff8a3c'];
const COATS = ['#7a4a2a', '#2b1d1a', '#b97a52', '#5a3a22', '#d9d2c4', '#8f5d36'];

/** A racehorse with its jockey, facing right. Two frames make a gallop. */
export function drawHorse(i: number, frame: number): HTMLCanvasElement {
  const [cv, c] = mk(26, 20);
  const coat = COATS[i % COATS.length];
  const dark = shade(coat, -0.3);
  const P = (x: number, y: number, w: number, hh: number, col: string) => R(c, x + 1, y + 1, w, hh, col);
  // body, neck, head
  P(5, 8, 13, 5, coat);
  P(16, 5, 3, 5, coat);
  P(18, 3, 5, 4, coat);
  P(22, 5, 2, 2, coat);
  P(19, 2, 1, 2, dark);
  P(21, 4, 1, 1, INK);
  P(15, 5, 2, 4, dark); // mane
  // tail
  P(3, 8, 2, 2, dark);
  P(2, 9 + (frame ? 1 : 0), 2, 3, dark);
  // legs
  if (frame === 0) {
    P(6, 13, 2, 4, dark); P(4, 15, 2, 2, dark);
    P(15, 13, 2, 3, dark); P(17, 14, 3, 2, dark);
    P(9, 13, 2, 3, coat); P(13, 13, 2, 4, coat);
  } else {
    P(7, 13, 2, 4, dark); P(8, 16, 2, 1, dark);
    P(14, 13, 2, 4, dark); P(13, 16, 2, 1, dark);
    P(10, 13, 2, 2, coat); P(12, 13, 2, 2, coat);
  }
  // jockey
  P(9, 4, 5, 4, SILKS[i % SILKS.length]);
  P(11, 1, 3, 3, '#f6d3b3');
  P(11, 0, 4, 2, SILKS[i % SILKS.length]);
  P(13, 6, 3, 1, '#f6d3b3');
  outerOutline(c, 0, 0, 26, 20);
  return cv;
}
export const HORSE_SILKS = SILKS;
