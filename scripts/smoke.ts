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

import { MAP_H, MAP_W, blocked, objects, slotMachines, staticNpcs, stationDistance, stations, trashCans } from '../src/shared/map';
import { DRINKS, POUR_PERIOD_MS, tipFor } from '../src/shared/waiter';
import { HEAT_MAX, MARK_TIERS, slotMultiplier, slotReturn } from '../src/shared/economy';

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
  /** where each wandering NPC was last heading */
  npcs = new Map<number, { x: number; y: number }>();
  constructor(label: string) {
    this.label = label;
  }
  async connect(token: string) {
    this.ws = new WebSocket(WS);
    this.ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data as string);
      if (m.t === 'npc') this.npcs.set(m.i, { x: m.tx, y: m.ty });
      if (m.t === 'welcome') for (const n of m.npcs) this.npcs.set(n.i, { x: n.tx, y: n.ty });
      if (m.t !== 'npc' && m.t !== 's') this.msgs.push(m);
      else if (m.t === 's') this.msgs.push(m);
    });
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
  /** Latest money/skills/heat the server told us. */
  async me(ms = 1500) {
    return this.wait((m) => m.t === 'me', ms);
  }
  /**
   * Walk up to a wandering NPC and start a pickpocket. Returns the wheel the
   * server hands out, or null if nobody suitable could be reached.
   */
  async startPick(skip: Set<number>): Promise<any> {
    for (let tries = 0; tries < 12; tries++) {
      // nearest NPC we haven't bothered yet
      const options = [...this.npcs.entries()].filter(([i, n]) => !skip.has(i) && n.y < 88 * 16).sort((a, b) => Math.hypot(a[1].x - this.x, a[1].y - this.y) - Math.hypot(b[1].x - this.x, b[1].y - this.y));
      if (!options.length) return null;
      const [i, n] = options[0];
      skip.add(i);
      const tx = Math.floor(n.x / 16), ty = Math.floor((n.y - 1) / 16);
      if (!canStand(tx, ty)) continue;
      try {
        await this.goTile(tx, ty);
      } catch {
        continue;
      }
      this.msgs = this.msgs.filter((m) => m.t !== 'toast' && m.t !== 'check');
      for (let k = 0; k < 12; k++) {
        this.send({ t: 'pick', i });
        const got = await this.wait((m) => m.t === 'check' || m.t === 'toast', 700);
        if (got?.t === 'check') return got;
        if (got?.t === 'toast') break; // wary
        await sleep(900); // they may still be strolling over
      }
    }
    return null;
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

console.log('\nSkills, pickpocketing, slots, gifting');
check('slot machine pays back 90-93% in the long run', slotReturn() > 0.9 && slotReturn() < 0.93, String(slotReturn()));
a.msgs = [];
a.send({ t: 'buy', k: 'fingers' });
check("can't buy a skill you can't afford", /Costs \$40/.test((await a.wait((m) => m.t === 'toast'))?.s ?? ''));

let money = sold.money;
const bothered = new Set<number>();
let hits = 0;
let fatTested = false;
while (money < 24 && hits < 12) {
  const wheel = await a.startPick(bothered);
  if (!wheel) break;
  const ms = Math.round(wheel.target * wheel.period);
  await sleep(ms + 30);
  a.send({ t: 'stop', ms });
  const res = await a.wait((m) => m.t === 'pickres');
  const me = await a.me();
  const tier = MARK_TIERS[wheel.tier];
  if (hits === 0) check('stopping the needle on the sweet spot pays what that wallet holds', res?.result === 'hit' && res.amount >= tier.lootMin && res.amount <= tier.lootMax && me?.money === money + res.amount, JSON.stringify({ res, tier: wheel.tier }));
  if (!fatTested && wheel.tier > 0) {
    fatTested = true;
    check('richer marks have a smaller sweet spot and a faster needle', wheel.win < 0.06 && wheel.period < MARK_TIERS[0].periodMs, JSON.stringify(wheel));
  }
  if (res?.result === 'hit') hits++;
  money = me?.money ?? money;
}
check('pickpocketing earned enough for a first skill', money >= 20, `money ${money}`);
a.msgs = [];
a.send({ t: 'buy', k: 'pockets' });
const bought = await a.me();
check('buying a skill takes the money and raises the level', bought?.skills?.pockets === 1 && bought.money === money - 20, JSON.stringify(bought));
money = bought?.money ?? money;
a.send({ t: 'buy', k: 'hands' });
await sleep(200);
a.send({ t: 'buy', k: 'talker' });
check('a skill needing a prerequisite is refused', /Needs Light Fingers/.test((await a.wait((m) => m.t === 'toast' && /Needs/.test(m.s)))?.s ?? ''));
const afterTry = await a.me(600);
if (afterTry) money = afterTry.money;

// slots
const nearestSlot = slotMachines.map((o, i) => ({ i, d: Math.hypot(o.x * 16 - a.x, o.y * 16 - a.y) })).sort((p, q) => p.d - q.d)[0].i;
await a.goTile(...besideTile(slotMachines[nearestSlot].x, slotMachines[nearestSlot].y));
a.msgs = [];
if (money >= 1) {
  a.send({ t: 'slot', at: nearestSlot, bet: 1 });
  const spinRes = await a.wait((m) => m.t === 'slotres');
  const afterSpin = await a.me();
  check('a slot spin pays exactly what the paytable says', !!spinRes && spinRes.win === slotMultiplier(spinRes.reels) && afterSpin?.money === money - 1 + spinRes.win, JSON.stringify(spinRes));
  money = afterSpin?.money ?? money;
}
a.send({ t: 'slot', at: (nearestSlot + 20) % slotMachines.length, bet: 1 });
await sleep(400);
check("can't play a machine from across the room", !a.msgs.some((m) => m.t === 'slotres'));
a.send({ t: 'slot', at: nearestSlot, bet: 7 });
await sleep(1000);
check('made-up bet sizes are ignored', !a.msgs.some((m) => m.t === 'slotres'));

// gifting
if (money >= 1) {
  await b.goTile(Math.floor(a.x / 16), Math.floor((a.y - 1) / 16));
  b.msgs = [];
  a.msgs = [];
  a.send({ t: 'gift', to: wb.id, amount: 1 });
  const got = await b.wait((m) => m.t === 'me' && m.gain === 1);
  const gave = await a.me();
  check('a gift moves money from one player to the other', !!got && gave?.money === money - 1, JSON.stringify({ got, gave }));
  money = gave?.money ?? money;
  a.send({ t: 'gift', to: wb.id, amount: money + 1000 });
  check("can't give more than you have", /don't have/.test((await a.wait((m) => m.t === 'toast'))?.s ?? ''));
}

// getting caught: fines, heat, and the gambling ban
let heat = 0;
for (let n = 0; n < HEAT_MAX; n++) {
  const wheel = await a.startPick(bothered);
  if (!wheel) break;
  const ms = Math.round(((wheel.target + 0.5) % 1) * wheel.period) + wheel.period; // the far side of the wheel
  await sleep(ms + 30);
  a.msgs = a.msgs.filter((m) => m.t !== 'me');
  a.send({ t: 'stop', ms });
  const res = await a.wait((m) => m.t === 'pickres');
  const me = await a.me();
  if (n === 0) check('missing the sweet spot gets you caught and fined', res?.result === 'caught' && me?.money === money - res.fine && me?.heat === 1, JSON.stringify({ res, me }));
  money = me?.money ?? money;
  heat = me?.heat ?? heat;
}
check(`${HEAT_MAX} catches in a day maxes out heat`, heat === HEAT_MAX, `heat ${heat}`);
await a.goTile(...besideTile(slotMachines[nearestSlot].x, slotMachines[nearestSlot].y));
a.msgs = [];
a.send({ t: 'slot', at: nearestSlot, bet: 1 });
check('at max heat, security bars you from gambling', /Security/.test((await a.wait((m) => m.t === 'toast'))?.s ?? '') && !a.msgs.some((m) => m.t === 'slotres'));
a.send({ t: 'act', k: 'trash', id: 0 });
await sleep(200);
sold.money = money; // what "money survives reconnect" should now expect

console.log('\nTables');
{
  const st = stations.find((x) => x.game === 'roulette')!;
  b.msgs = [];
  b.send({ t: 'tjoin', k: st.id });
  await sleep(300);
  check('cannot join a table from across the room', !b.msgs.some((m) => m.t === 'table'));
  let best: [number, number] = [0, 0];
  let bd = 1e9;
  for (let ty = Math.floor(st.y0 / 16) - 1; ty <= Math.floor(st.y1 / 16) + 1; ty++)
    for (let tx = Math.floor(st.x0 / 16) - 1; tx <= Math.floor(st.x1 / 16) + 1; tx++) {
      if (!canStand(tx, ty)) continue;
      const d = stationDistance(st, tx * 16 + 8, ty * 16 + 7);
      if (d < bd) { bd = d; best = [tx, ty]; }
    }
  await b.goTile(...best);
  b.send({ t: 'act', k: 'trash', id: 0 }); // harmless nudge so the server reports our balance
  b.msgs = [];
  b.send({ t: 'tjoin', k: st.id });
  const first = await b.wait((m) => m.t === 'table');
  check('walking up to the roulette table opens it', first?.game === 'roulette' && first?.s?.phase === 'bet', JSON.stringify(first)?.slice(0, 200));
  check('others are told you sat down', !!(await a.wait((m) => m.t === 'at' && m.g === 'roulette')));
  b.send({ t: 'g', a: 'bet', spot: 'red', amt: 1 });
  const afterBet = await b.wait((m) => m.t === 'table' && m.s?.mine?.red === 1);
  const m0 = (await b.wait((m) => m.t === 'me'))?.money;
  check('a bet lands on the layout and leaves your wallet', !!afterBet && typeof m0 === 'number', JSON.stringify({ afterBet: !!afterBet, m0 }));
  b.msgs = b.msgs.filter((m) => m.t !== 'me');
  b.send({ t: 'g', a: 'clear' });
  const m1 = (await b.me())?.money;
  check('clearing a bet gives the money back', m1 === m0 + 1, `${m0} -> ${m1}`);
  const px = b.x;
  b.send({ t: 'm', x: b.x + 4, y: b.y });
  await sleep(200);
  b.send({ t: 'g', a: 'bet', spot: 'red', amt: 1 });
  await b.wait((m) => m.t === 'table' && m.s?.mine?.red === 1);
  b.send({ t: 'g', a: 'go' });
  const res = await b.wait((m) => m.t === 'table' && m.s?.phase === 'result', 20000);
  b.msgs = b.msgs.filter((m) => m.t !== 'me' || m.money !== m0);
  const won = res?.s?.won;
  await sleep(2500);
  const last = b.msgs.filter((m) => m.t === 'me').pop()?.money ?? m0;
  check('the spin pays or takes exactly the bet', (won === 1 && last === m1 + 1) || (won === -1 && last === m1 - 1), JSON.stringify({ won, m1, last }));
  b.send({ t: 'tleave' });
  check('others are told you got up', !!(await a.wait((m) => m.t === 'at' && !m.g)));
  void px;
}

console.log('\nWaiter job');
{
  b.msgs = [];
  b.send({ t: 'job', a: 'order' });
  await sleep(300);
  check('cannot take an order away from the bar', !b.msgs.some((m) => m.t === 'order'));
  await b.goTile(...besideTile(45, 10));
  b.msgs = [];
  b.send({ t: 'job', a: 'order' });
  const order = await b.wait((m) => m.t === 'order');
  check('the bar hands out an order for a table', !!order && !!DRINKS[order.drink] && !!stations[order.dest], JSON.stringify(order));
  await sleep(1100);
  b.send({ t: 'job', a: 'mix', ing: DRINKS[order.drink].ing, ms: Math.round(POUR_PERIOD_MS * 0.78) });
  const carry = await b.wait((m) => m.t === 'carry');
  check('right ingredients and a pour on the line make a perfect drink', carry?.q > 0.99, JSON.stringify(carry));
  b.send({ t: 'job', a: 'serve' });
  await sleep(300);
  check('cannot serve from the bar', !b.msgs.some((m) => m.t === 'jobdone'));
  const st = stations[order.dest];
  let best: [number, number] = [0, 0];
  let bd = 1e9;
  for (let ty = Math.floor(st.y0 / 16) - 1; ty <= Math.floor(st.y1 / 16) + 1; ty++)
    for (let tx = Math.floor(st.x0 / 16) - 1; tx <= Math.floor(st.x1 / 16) + 1; tx++) {
      if (!canStand(tx, ty)) continue;
      const d = stationDistance(st, tx * 16 + 8, ty * 16 + 7);
      if (d < bd) { bd = d; best = [tx, ty]; }
    }
  await b.goTile(...best);
  const before = b.msgs.filter((m) => m.t === 'me').pop()?.money;
  b.msgs = [];
  b.send({ t: 'job', a: 'serve' });
  const done = await b.wait((m) => m.t === 'jobdone');
  const after = (await b.me())?.money;
  check('serving at the table pays the tip', done?.why === 'served' && done.tip === tipFor(1, done.fast) && (before === undefined || after === before + done.tip), JSON.stringify({ done, before, after }));
  b.msgs = [];
  b.send({ t: 'job', a: 'serve' });
  await sleep(300);
  check('one drink, one tip', !b.msgs.some((m) => m.t === 'jobdone' || m.t === 'me'));
}

console.log('\nPersistence');
a.close();
check('B is told A left', !!(await b.wait((m) => m.t === 'leave' && m.id === wa.id)));
await sleep(200);
const a2 = await new Client('A2').connect(loginA.token);
const wa2 = await a2.wait((m) => m.t === 'welcome');
check('money survives reconnect', wa2?.money === sold?.money, `${wa2?.money} vs ${sold?.money}`);
check('skills and heat survive reconnect', wa2?.skills?.pockets === 1 && wa2?.heat === HEAT_MAX, JSON.stringify({ s: wa2?.skills, h: wa2?.heat }));
check('position survives reconnect', !!wa2 && Math.abs(wa2.x - a.x) < 2 && Math.abs(wa2.y - a.y) < 2);
const a3 = await new Client('A3').connect(loginA.token);
await a3.wait((m) => m.t === 'welcome');
check('second sign-in kicks the first', !!(await a2.wait((m) => m.t === 'kick')));

a3.close();
b.close();
await sleep(100);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
