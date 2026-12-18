// End-to-end check of the server: accounts, lockout, multiplayer sync,
// movement validation, bottle economy, persistence.
//
//   1. npm run preview        (or: npx wrangler dev)
//   2. npm test               (or: npx tsx scripts/smoke.ts https://your-worker-url)
//
// Routes are found by path-finding over the real map, so this keeps working
// when the layout changes.
//
// The server allows 20 sign-in requests a minute per IP address, so wait a
// minute between runs.

import { MAP_H, MAP_W, blocked, objects, staticNpcs, trashCans } from '../src/shared/map';

const BASE = (process.argv[2] ?? 'http://localhost:8787').replace(/\/$/, '');
const WS = BASE.replace(/^http/, 'ws') + '/ws';

let passed = 0;
let failed = 0;
function check(name: string, cond: unknown, detail = '') {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name} ${detail}`);
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function post(path: string, body: unknown): Promise<any> {
  const res = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return res.json();
}

// ---- path-finding over the tile grid ----
const centre = (tx: number, ty: number) => ({ x: tx * 16 + 8, y: ty * 16 + 11 });
const canStand = (tx: number, ty: number) => tx >= 0 && ty >= 0 && tx < MAP_W && ty < MAP_H && !blocked(tx * 16 + 8, ty * 16 + 11);
function route(fx: number, fy: number, tx: number, ty: number): [number, number][] {
  const prev = new Int32Array(MAP_W * MAP_H).fill(-1);
  const start = fy * MAP_W + fx;
  prev[start] = start;
  const q = [start];
  for (let h = 0; h < q.length; h++) {
    const cur = q[h];
    if (cur === ty * MAP_W + tx) break;
    const cx = cur % MAP_W, cy = Math.floor(cur / MAP_W);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy, ni = ny * MAP_W + nx;
      if (!canStand(nx, ny) || prev[ni] !== -1) continue;
      prev[ni] = cur;
      q.push(ni);
    }
  }
  const out: [number, number][] = [];
  let cur = ty * MAP_W + tx;
  if (prev[cur] === -1) throw new Error(`no route to ${tx},${ty}`);
  while (cur !== start) {
    out.push([cur % MAP_W, Math.floor(cur / MAP_W)]);
    cur = prev[cur];
  }
  return out.reverse();
}
/** A free tile right next to the given footprint, preferring the south side. */
function besideTile(x0: number, y0: number, w = 1, h = 1): [number, number] {
  const options: [number, number][] = [];
  for (let x = x0; x < x0 + w; x++) options.push([x, y0 + h]);
  for (let y = y0; y < y0 + h; y++) options.push([x0 - 1, y], [x0 + w, y]);
  for (let x = x0; x < x0 + w; x++) options.push([x, y0 - 1]);
  const hit = options.find(([x, y]) => canStand(x, y));
  if (!hit) throw new Error(`nowhere to stand beside ${x0},${y0}`);
  return hit;
}

class Client {
  label: string;
  msgs: any[] = [];
  closed = false;
  ws!: WebSocket;
  x = 0;
  y = 0;
  constructor(label: string) {
    this.label = label;
  }
  async connect(token: string) {
    this.ws = new WebSocket(WS);
    this.ws.addEventListener('message', (ev) => this.msgs.push(JSON.parse(ev.data as string)));
    this.ws.addEventListener('close', () => (this.closed = true));
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res);
      this.ws.addEventListener('error', rej);
    });
    this.send({ t: 'auth', token });
    return this;
  }
  send(m: unknown) {
    this.ws.send(JSON.stringify(m));
  }
  async wait(pred: (m: any) => boolean, ms = 3000): Promise<any> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const i = this.msgs.findIndex(pred);
      if (i >= 0) return this.msgs.splice(i, 1)[0];
      await sleep(15);
    }
    return null;
  }
  /** Walk in a straight line at a brisk but honest pace. */
  async walk(x: number, y: number) {
    const step = 22;
    for (;;) {
      const dx = x - this.x;
      const dy = y - this.y;
      const d = Math.hypot(dx, dy);
      if (d < 0.5) break;
      const s = Math.min(step, d);
      this.x += (dx / d) * s;
      this.y += (dy / d) * s;
      this.send({ t: 'm', x: this.x, y: this.y, d: 0, mv: true });
      await sleep(250);
    }
  }
  /** Walk to a tile along a real path through the casino. */
  async goTile(tx: number, ty: number) {
    const from: [number, number] = [Math.floor(this.x / 16), Math.floor((this.y - 1) / 16)];
    const first = centre(from[0], from[1]);
    await this.walk(first.x, first.y);
    for (const [x, y] of route(from[0], from[1], tx, ty)) {
      const c = centre(x, y);
      await this.walk(c.x, c.y);
    }
    this.send({ t: 'm', x: this.x, y: this.y, d: 0, mv: false });
    await sleep(120);
  }
  close() {
    this.ws.close();
  }
}

const tag = Math.random().toString(36).slice(2, 7);
const A = `a_${tag}`;
const B = `b_${tag}`;
const C = `c_${tag}`;

console.log(`Testing ${BASE}\n\nAccounts`);
const status = await (await fetch(BASE + '/api/status')).json();
check('status endpoint', status.ok === true && status.max === 10);
check('rejects bad username', (await post('/api/register', { username: 'a!', pin: '1234' })).ok === false);
check('rejects bad PIN', (await post('/api/register', { username: A, pin: '12a4' })).ok === false);
const regA = await post('/api/register', { username: A, pin: '1234' });
check('register A', regA.ok && typeof regA.token === 'string');
const regB = await post('/api/register', { username: B, pin: '4321' });
check('register B', regB.ok);
check('duplicate username refused (case-insensitive)', (await post('/api/register', { username: A.toUpperCase(), pin: '1111' })).ok === false);
const loginA = await post('/api/login', { username: A, pin: '1234' });
check('login with right PIN', loginA.ok && loginA.name === A);
check('login with wrong PIN refused', (await post('/api/login', { username: A, pin: '0000' })).ok === false);
check('right PIN still works after one miss', (await post('/api/login', { username: A, pin: '1234' })).ok === true);

await post('/api/register', { username: C, pin: '5555' });
let last;
for (let i = 0; i < 5; i++) last = await post('/api/login', { username: C, pin: '0000' });
check('5 wrong PINs lock the account', /locked/i.test(last.error ?? ''), JSON.stringify(last));
const lockedTry = await post('/api/login', { username: C, pin: '5555' });
check('locked account refuses even the right PIN', lockedTry.ok === false && /Too many/i.test(lockedTry.error ?? ''));

console.log('\nNetworking');
const bad = await new Client('bad').connect('not-a-token');
check('bad token is kicked', !!(await bad.wait((m) => m.t === 'kick')));

const a = await new Client('A').connect(loginA.token);
const wa = await a.wait((m) => m.t === 'welcome');
check('A gets welcome', !!wa && wa.name === A && wa.money === 0, JSON.stringify(wa)?.slice(0, 200));
a.x = wa.x;
a.y = wa.y;
check('world has NPCs and trash cans', wa.npcs.length > 10 && wa.trash.length === trashCans.length);

const b = await new Client('B').connect(regB.token);
const wb = await b.wait((m) => m.t === 'welcome');
b.x = wb.x;
b.y = wb.y;
check('B sees A already in the casino', wb.players.some((p) => p.name === A));
const joined = await a.wait((m) => m.t === 'join');
check('A is told B joined', joined?.p?.name === B);

console.log('\nMovement');
const fountain = objects.find((o) => o.type === 'fountain')!;
await a.goTile(fountain.x + 1, fountain.y + fountain.h); // stand just south of the lobby fountain
const snap = await b.wait((m) => m.t === 's' && m.p.some((e: number[]) => e[0] === wa.id && Math.abs(e[1] - a.x) < 2 && Math.abs(e[2] - a.y) < 2), 2000);
check("B receives A's movement", !!snap);
a.msgs = a.msgs.filter((m) => m.t !== 'fix');
a.send({ t: 'm', x: a.x + 600, y: a.y, d: 0, mv: true });
const fix = await a.wait((m) => m.t === 'fix');
check('teleport is refused and corrected', !!fix && Math.abs(fix.x - a.x) < 2);
// A short, honest-sized step north into the fountain must be refused.
a.send({ t: 'm', x: a.x, y: a.y - 10, d: 3, mv: true });
const wallFix = await a.wait((m) => m.t === 'fix', 1500);
check('walking into a solid object is refused', !!wallFix && Math.abs(wallFix.y - a.y) < 2, JSON.stringify(wallFix));

console.log('\nChat');
a.send({ t: 'chat', s: 'hello from A' });
const chat = await b.wait((m) => m.t === 'chat');
check('chat reaches the other player', chat?.s === 'hello from A' && chat?.name === A);

console.log('\nBottles and money');
// Use the nearest-listed trash can that still has bottles; a can stays empty
// for 3-5 minutes after someone searches it.
const canId = wa.trash.findIndex((has: boolean, i: number) => has && trashCans[i].y < 88 && trashCans[i].x < 100);
if (canId < 0) {
  console.log('  Every indoor can was emptied by a recent run. Re-run in 5 minutes for the money checks.');
  process.exit(failed ? 1 : 0);
}
await a.goTile(...besideTile(trashCans[canId].x, trashCans[canId].y));
a.send({ t: 'act', k: 'trash', id: canId });
const busy = await a.wait((m) => m.t === 'busy');
check('rummaging starts', !!busy && busy.ms > 0, `pos ${a.x},${a.y}`);
const emptied = await b.wait((m) => m.t === 'trash' && m.id === canId && m.has === false);
check('other players see the can emptied', !!emptied);
const loot = await a.wait((m) => m.t === 'me' && m.found > 0, 4000);
check('bottles are granted', !!loot && loot.bottles === loot.found && loot.bottles >= 1 && loot.bottles <= 3, JSON.stringify(loot));
a.send({ t: 'act', k: 'trash', id: canId });
check('an empty can gives nothing', !!(await a.wait((m) => m.t === 'toast')));
a.send({ t: 'act', k: 'sell' });
await sleep(300);
check('cannot sell from across the map', !a.msgs.some((m) => m.t === 'me'));

const gus = staticNpcs[0];
await a.goTile(...besideTile(Math.floor(gus.x / 16), Math.floor((gus.y - 4) / 16))); // all the way out to Gus on the street
a.send({ t: 'act', k: 'sell' });
const sold = await a.wait((m) => m.t === 'me' && m.gain > 0);
check('selling pays $2 per bottle', !!sold && sold.gain === loot.bottles * 2 && sold.money === sold.gain && sold.bottles === 0, JSON.stringify(sold));

console.log('\nPersistence');
a.close();
check('B is told A left', !!(await b.wait((m) => m.t === 'leave' && m.id === wa.id)));
await sleep(200);
const a2 = await new Client('A2').connect(loginA.token);
const wa2 = await a2.wait((m) => m.t === 'welcome');
check('money survives reconnect', wa2?.money === sold?.money, `${wa2?.money} vs ${sold?.money}`);
check('position survives reconnect', !!wa2 && Math.abs(wa2.x - a.x) < 2 && Math.abs(wa2.y - a.y) < 2);
const a3 = await new Client('A3').connect(loginA.token);
await a3.wait((m) => m.t === 'welcome');
check('second sign-in kicks the first', !!(await a2.wait((m) => m.t === 'kick')));

a3.close();
b.close();
await sleep(100);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
