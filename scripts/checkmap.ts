// Sanity-checks the casino layout: nothing placed on a wall, and every trash
// can, NPC and play station can actually be walked to from the front door.
//   npx tsx scripts/checkmap.ts          (add --print for an ASCII floor plan)
import { MAP_H, MAP_W, SPAWN, T, blocked, mapErrors, objects, solid, staticNpcs, tiles } from '../src/shared/map';

const stand = (tx: number, ty: number) => !blocked(tx * 16 + 8, ty * 16 + 11);
const seen = new Uint8Array(MAP_W * MAP_H);
const start = [Math.floor(SPAWN.x / 16), Math.floor((SPAWN.y - 1) / 16)];
const queue = [start];
seen[start[1] * MAP_W + start[0]] = 1;
while (queue.length) {
  const [x, y] = queue.pop()!;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= MAP_W || ny >= MAP_H || seen[ny * MAP_W + nx] || !stand(nx, ny)) continue;
    seen[ny * MAP_W + nx] = 1;
    queue.push([nx, ny]);
  }
}
const errors = [...mapErrors];
if (!stand(start[0], start[1])) errors.push('spawn point is blocked');
const reachableNextTo = (x0: number, y0: number, w: number, h: number) => {
  for (let y = y0 - 1; y <= y0 + h; y++) for (let x = x0 - 1; x <= x0 + w; x++) if (x >= 0 && y >= 0 && x < MAP_W && y < MAP_H && seen[y * MAP_W + x]) return true;
  return false;
};
const skip = new Set(['shelf', 'elevator', 'lockers', 'car', 'rope']);
for (const o of objects) {
  if (skip.has(o.type)) continue;
  const locked = tiles[o.y * MAP_W + o.x] === T.GOLD; // the high-limit room is roped off on purpose
  if (o.type === 'tvwall') { if (!reachableNextTo(o.x, o.y + 1, o.w, 1)) errors.push('tvwall unreachable'); continue; }
  if (!locked && !reachableNextTo(o.x, o.y, o.w, o.h)) errors.push(`${o.type} at ${o.x},${o.y} cannot be reached`);
}
for (const n of staticNpcs) if (!reachableNextTo(Math.floor(n.x / 16), Math.floor((n.y - 4) / 16), 1, 1)) errors.push(`${n.name} cannot be reached`);
let walkable = 0, unreachable = 0;
for (let i = 0; i < tiles.length; i++) if (tiles[i] > T.WALL && !solid[i]) { walkable++; if (!seen[i] && tiles[i] !== T.GOLD && stand(i % MAP_W, Math.floor(i / MAP_W))) unreachable++; }
if (process.argv.includes('--print')) {
  const ch = ' #.$w:sS_=,m~+a-/f';
  for (let y = 0; y < MAP_H; y++) {
    let row = '';
    for (let x = 0; x < MAP_W; x++) row += solid[y * MAP_W + x] >= 2 ? 'O' : ch[tiles[y * MAP_W + x]];
    console.log(row);
  }
}
console.log(`${objects.length} objects, ${walkable} walkable tiles, ${unreachable} standable tiles cut off from the door`);
console.log(errors.length ? errors.join('\n') : 'layout OK');
process.exit(errors.length ? 1 : 0);
