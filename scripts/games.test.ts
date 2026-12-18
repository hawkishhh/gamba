// Offline checks of every table game: rules, payouts, house edge, and that no
// table can get stuck. Runs thousands of rounds on a fake clock in seconds.
//   npm run test:games

import { bestHand, handLabel, rank5 } from '../src/shared/cards';
import { PLINKO_MULT, ROULETTE_OUTSIDE, WHEEL_SEGMENTS, WHEEL_SPOTS, rouletteReturn } from '../src/shared/games';
import type { Host, TP, Table } from '../src/server/tables/base';
import { ArmWrestling, PrizeWheel, Races, Roulette, makeField, raceTimes } from '../src/server/tables/round';
import { Craps, Plinko, crapsOneRoll } from '../src/server/tables/small';
import { Blackjack } from '../src/server/tables/blackjack';
import { Poker, buildPots } from '../src/server/tables/poker';

let passed = 0;
let failed = 0;
function check(name: string, cond: unknown, detail = '') {
  if (cond) passed++;
  else failed++;
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : ' ' + detail}`);
}
const pct = (x: number) => (x * 100).toFixed(1) + '%';

// ---- a pretend casino: wallets, and money "held" on tables ----
class FakeHost implements Host {
  held = new Map<string, number>();
  wallets = new Map<string, TP>();
  views = new Map<string, any>();
  events: any[] = [];
  toasts: string[] = [];
  staked = 0;
  returned = 0;
  player(name: string, money: number): TP {
    const p = { id: this.wallets.size + 1, key: name.toLowerCase(), name, money };
    this.wallets.set(p.key, p);
    return p;
  }
  send(p: TP, msg: any) {
    if (msg.t === 'table') this.views.set(p.key, msg.s);
    else if (msg.t === 'tev') this.events.push(msg.e);
    else this.toasts.push(msg.s);
  }
  take(p: TP, amt: number) {
    if (!(amt > 0) || p.money < amt) return false;
    p.money -= amt;
    this.held.set(p.key, (this.held.get(p.key) ?? 0) + amt);
    return true;
  }
  settle(key: string, staked: number, returned: number) {
    const h = (this.held.get(key) ?? 0) - staked;
    if (h < 0) throw new Error(`settled more than was held for ${key}`);
    this.held.set(key, h);
    this.wallets.get(key)!.money += returned;
    this.staked += staked;
    this.returned += returned;
  }
  barred() {
    return false;
  }
  pop() {}
  totalHeld() {
    return [...this.held.values()].reduce((a, b) => a + b, 0);
  }
}
/** Run a table forward on a fake clock. */
function run(table: Table, clock: { t: number }, ms: number, each?: () => void) {
  const end = clock.t + ms;
  while (clock.t < end) {
    clock.t += 100;
    table.tick(clock.t);
    each?.();
  }
}

console.log('\nCards');
const C = (s: string) => s.split(' ').map((x) => 'A23456789TJQK'.indexOf(x[0]) + 13 * 'shdc'.indexOf(x[1]));
const order = ['Ah Kd 9s 5c 2h', 'Ah Ad 9s 5c 2h', 'Ah Ad 9s 9c 2h', 'Ah Ad As 5c 2h', 'Ah 2d 3s 4c 5h', '6h 2d 3s 4c 5h', 'Ah Kh 9h 5h 2h', 'Ah Ad As 5c 5h', 'Ah Ad As Ac 2h', '9h 8h 7h 6h 5h'].map((h) => rank5(C(h)));
check('poker hands rank in the right order (wheel straight is the lowest straight)', order.every((v, i) => i === 0 || v > order[i - 1]), order.join(','));
check('a pair lying on the board is not called your pair', /on the board/.test(handLabel(C('Ah 7c'), C('9d 9s 2c'))) && handLabel(C('Ah 9c'), C('9d 9s 2c')) === 'Three of a kind' && handLabel(C('Ah Ac'), C('9d 9s 2c')) === 'Two pair' && handLabel(C('Ah 7c'), C('Ad 9s 2c')) === 'Pair' && handLabel(C('Ah 7c'), C('Kd 9s 2c 4h 5h')) === 'High card' && /Two pair on the board/.test(handLabel(C('Ah 7c'), C('9d 9s 2c 2h Kd'))));
check('best five of seven is found', bestHand(C('Ah Kh 2c 3d Qh Jh Th')).name === 'Straight flush' && bestHand(C('2c 2d 2h 9s 9d Kc Ks')).name === 'Full house');
check('kickers break ties', rank5(C('Ah Ad Ks 5c 2h')) > rank5(C('Ac As Qs 5d 2c')) && rank5(C('Ah Ad Ks 5c 2h')) === rank5(C('Ac As Kd 5d 2c')));
const pots = buildPots([{ id: 0, total: 20, folded: false }, { id: 1, total: 50, folded: false }, { id: 2, total: 50, folded: false }, { id: 3, total: 10, folded: true }]);
check('side pots: short all-in can only win the main pot', pots.length === 2 && pots[0].amount === 70 && pots[0].eligible.length === 3 && pots[1].amount === 60 && pots[1].eligible.join() === '1,2', JSON.stringify(pots));

console.log('\nPayout tables (exact)');
const rr = [...ROULETTE_OUTSIDE, 'n0', 'n17'].map((s) => Array.from({ length: 37 }, (_, n) => rouletteReturn(s, n)).reduce((a, b) => a + b, 0) / 37);
check(`roulette: every bet pays back 97.3% (${pct(rr[0])})`, rr.every((v) => Math.abs(v - 36 / 37) < 1e-9), rr.join(','));
const wr = WHEEL_SPOTS.map((s) => (WHEEL_SEGMENTS.filter((x) => x === s).length * Number(s.slice(1))) / WHEEL_SEGMENTS.length);
check(`prize wheel pays back 87.5-91.7% (${wr.map(pct).join(', ')})`, wr.every((v) => v > 0.87 && v < 0.92));
const binom = [1, 10, 45, 120, 210, 252, 210, 120, 45, 10, 1];
const pr = binom.reduce((a, b, i) => a + b * PLINKO_MULT[i], 0) / 1024;
check(`plinko pays back about 92% (${pct(pr)})`, pr > 0.9 && pr < 0.93);
const dice: number[] = [];
for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) dice.push(a + b);
const fieldR = dice.reduce((n, s) => n + crapsOneRoll('field', s), 0) / 36;
const sevenR = dice.reduce((n, s) => n + crapsOneRoll('any7', s), 0) / 36;
check(`craps one-roll bets: field ${pct(fieldR)}, any seven ${pct(sevenR)}`, fieldR > 0.96 && fieldR < 0.98 && Math.abs(sevenR - 30 / 36) < 1e-9);

console.log('\nHorse races');
{
  let ret = 0;
  let n = 0;
  let favWins = 0;
  for (let f = 0; f < 150; f++) {
    const field = makeField();
    const fav = field.reduce((b, h, i) => (h.odds < field[b].odds ? i : b), 0);
    for (let r = 0; r < 200; r++) {
      const w = raceTimes(field.map((h) => h.rating)).order[0];
      ret += field[w].odds / 6; // $1 on every horse
      n++;
      if (w === fav) favWins++;
    }
  }
  check(`races pay back 80-92% when betting the whole field (${pct(ret / n)}); favourite wins ${pct(favWins / n)}`, ret / n > 0.8 && ret / n < 0.92);
}

console.log('\nRound tables on a fake clock');
for (const [name, make, spot, lo, hi] of [
  ['roulette (always red)', (h: Host) => new Roulette(h, 'r'), 'red', 0.93, 1.01],
  ['prize wheel (always x2)', (h: Host) => new PrizeWheel(h, 'w'), 'x2', 0.88, 0.95],
  ['races (always horse 1)', (h: Host) => new Races(h, 'h'), 'h0', 0.6, 1.1],
  ['arm wrestling bouts (always left)', (h: Host) => new ArmWrestling(h, 'a'), 'a', 0.82, 1.0],
] as const) {
  const host = new FakeHost();
  const p = host.player('Bot', 1e9);
  const clock = { t: 1000 };
  const table = make(host);
  table.join(p, clock.t);
  let rounds = 0;
  let stuckFor = 0;
  let last = '';
  for (let i = 0; i < 400000 && rounds < 4000; i++) {
    const v = host.views.get('bot');
    if (v.phase === 'bet' && !v.mine[spot]) {
      table.act(p, 'bet', { spot, amt: 5 }, clock.t);
      table.act(p, 'go', {}, clock.t);
    }
    if (v.phase === 'result' && last !== 'result') rounds++;
    stuckFor = v.phase === last ? stuckFor + 1 : 0;
    last = v.phase;
    clock.t += v.phase === 'bet' ? 100 : 1000;
    table.tick(clock.t);
    if (stuckFor > 400) break;
  }
  table.leave(p, clock.t);
  run(table, clock, 60000);
  const rtp = host.returned / host.staked;
  check(`${name}: ${rounds} rounds, paid back ${pct(rtp)}, nothing left on the table`, rounds >= 4000 && rtp > lo && rtp < hi && host.totalHeld() === 0, `rounds ${rounds} held ${host.totalHeld()} rtp ${rtp}`);
}

console.log('\nArm wrestling between two players');
{
  const host = new FakeHost();
  const a = host.player('Ann', 100);
  const b = host.player('Bob', 100);
  const clock = { t: 1000 };
  const t = new ArmWrestling(host, 'a');
  t.join(a, clock.t);
  t.join(b, clock.t);
  t.act(a, 'bet', { spot: 'a', amt: 5 }, clock.t); // a bet on the NPC bout gets refunded when the duel starts
  t.act(a, 'challenge', { stake: 25 }, clock.t);
  t.act(b, 'accept', {}, clock.t);
  check('accepting a challenge takes both stakes and refunds the NPC bout', a.money === 75 && b.money === 75 && host.views.get('ann').duel?.stake === 25, `${a.money} ${b.money}`);
  t.act(a, 'tap', {}, clock.t);
  check("tapping before the countdown ends doesn't count", host.views.get('ann').duel.x === 0);
  run(t, clock, 3100);
  for (let i = 0; i < 60; i++) {
    clock.t += 50;
    t.act(a, 'tap', {}, clock.t);
    if (i % 3 === 0) t.act(b, 'tap', {}, clock.t);
    t.tick(clock.t);
  }
  check('the faster tapper wins the pot', a.money === 125 && b.money === 75 && host.views.get('bob').duel?.winner === 'Ann', `${a.money} ${b.money} ${JSON.stringify(host.views.get('bob').duel)}`);
  run(t, clock, 6000);
  check('the table goes back to NPC bouts afterwards', host.views.get('ann').phase === 'bet' && host.views.get('ann').duel === null && host.totalHeld() === 0);
  t.act(a, 'challenge', { stake: 25 }, clock.t);
  t.act(b, 'accept', {}, clock.t);
  t.leave(b, clock.t);
  check('walking away from a match forfeits it', a.money === 150 && b.money === 50 && host.totalHeld() === 0, `${a.money} ${b.money}`);
}

console.log('\nCraps');
for (const [spot, lo, hi] of [['pass', 0.97, 1.0], ['dont', 0.97, 1.0], ['field', 0.955, 0.99], ['any7', 0.8, 0.87]] as const) {
  const host = new FakeHost();
  const p = host.player('Bot', 1e9);
  const clock = { t: 1000 };
  const table = new Craps(host, 'c');
  table.join(p, clock.t);
  let idle = 0;
  for (let i = 0; i < 600000 && host.staked < 200000; i++) {
    const v = host.views.get('bot');
    if (v.phase === 'bet' && !v.mine[spot] && !((spot === 'pass' || spot === 'dont') && v.point)) table.act(p, 'bet', { spot, amt: 5 }, clock.t);
    if (v.phase === 'bet') table.act(p, 'go', {}, clock.t);
    clock.t += 1000;
    const before = v.rolls;
    table.tick(clock.t);
    idle = host.views.get('bot').rolls === before ? idle + 1 : 0;
    if (idle > 60) break;
  }
  table.act(p, 'clear', {}, clock.t);
  table.leave(p, clock.t);
  run(table, clock, 1800000); // a line bet left riding still gets settled after its owner walks away
  const rtp = host.returned / host.staked;
  check(`${spot}: paid back ${pct(rtp)} over $${host.staked.toLocaleString()} bet, never stuck`, idle <= 60 && rtp > lo && rtp < hi && host.totalHeld() === 0, `idle ${idle} held ${host.totalHeld()}`);
}

console.log('\nPlinko');
{
  const host = new FakeHost();
  const p = host.player('Bot', 1e9);
  const t = new Plinko(host, 'p');
  t.join(p, 0);
  for (let i = 0; i < 60000; i++) t.act(p, 'drop', { bet: 2 }, i * 500);
  const ok = host.events.every((e) => e.bin === e.path.reduce((a: number, b: number) => a + b, 0) && e.win === 2 * PLINKO_MULT[e.bin]);
  check(`60,000 balls: every payout matches its bin, paid back ${pct(host.returned / host.staked)}`, ok && host.returned / host.staked > 0.88 && host.returned / host.staked < 0.96 && host.totalHeld() === 0);
}

console.log('\nBlackjack');
{
  const host = new FakeHost();
  const p = host.player('Bot', 1e9);
  const w = host.player('Watcher', 1e9);
  const clock = { t: 1000 };
  const table = new Blackjack(host, 'b');
  table.join(p, clock.t);
  table.join(w, clock.t);
  table.act(p, 'sit', {}, clock.t);
  let rounds = 0;
  let last = '';
  let stuck = 0;
  let maxStuck = 0;
  let heldBad = 0;
  let splits = 0;
  let doubles = 0;
  for (let i = 0; i < 3000000 && rounds < 6000; i++) {
    const v = host.views.get('bot');
    const me = v.seats[v.mySeat];
    if (v.phase === 'bet') {
      if (last !== 'bet') {
        rounds++;
        if (host.totalHeld() !== 0) heldBad++;
      }
      if (me && !me.bet) {
        table.act(p, 'bet', { amt: 10 }, clock.t);
        if (rounds % 3 === 0) table.act(w, 'behind', { seat: v.mySeat, amt: 5 }, clock.t);
      }
    } else if (v.phase === 'play' && v.turn && v.turn.s === v.mySeat) {
      const h = me.hands[v.turn.h];
      const up = Math.min(10, (v.dealer[0] % 13) + 1) === 1 ? 11 : Math.min(10, (v.dealer[0] % 13) + 1);
      let a = h.soft ? (h.total <= 17 ? 'hit' : 'stand') : h.total <= 11 ? 'hit' : h.total <= 16 ? (up <= 6 ? 'stand' : 'hit') : 'stand';
      if (v.can?.split && Math.random() < 0.5) (a = 'split'), splits++;
      else if (v.can?.double && (h.total === 10 || h.total === 11)) (a = 'double'), doubles++;
      table.act(p, a, {}, clock.t);
    }
    stuck = v.phase === last && v.phase !== 'bet' ? stuck + 1 : 0;
    maxStuck = Math.max(maxStuck, stuck);
    last = v.phase;
    clock.t += 100;
    table.tick(clock.t);
  }
  table.leave(p, clock.t);
  table.leave(w, clock.t);
  run(table, clock, 120000);
  const rtp = host.returned / host.staked;
  check(`${rounds} rounds with splits (${splits}), doubles (${doubles}) and bets behind: paid back ${pct(rtp)}`, rounds >= 6000 && rtp > 0.95 && rtp < 1.02, `rounds ${rounds}`);
  check('no hand ever stalls, and all money is settled between rounds', maxStuck < 400 && heldBad === 0 && host.totalHeld() === 0, `maxStuck ${maxStuck} heldBad ${heldBad} held ${host.totalHeld()}`);
}

console.log('\nPoker');
{
  const host = new FakeHost();
  const bots = [host.player('Ann', 1e7), host.player('Bob', 1e7), host.player('Cy', 1e7)];
  const clock = { t: 1000 };
  const table = new Poker(host, 'p') as any;
  for (const b of bots) table.join(b, clock.t);
  let hands = 0;
  let last = '';
  let startChips = 0;
  let startRake = 0;
  let startSeats = 0;
  let leaks = 0;
  let idle = 0;
  let maxIdle = 0;
  let showdowns = 0;
  let lastHands = 0;
  for (let i = 0; i < 4000000 && hands < 3000; i++) {
    for (const b of bots) {
      const v = host.views.get(b.key);
      // sit when out; now and then leave mid-hand or top up
      if (v.mySeat < 0) {
        if (Math.random() < 0.02) table.act(b, 'sit', {}, clock.t);
      } else if (Math.random() < 0.0004) table.act(b, 'unsit', {}, clock.t);
      else if (v.act) {
        const r = Math.random();
        if (v.act.owe === 0) r < 0.75 ? table.act(b, 'check', {}, clock.t) : table.act(b, 'raise', { to: v.act.minTo + Math.floor(Math.random() * 12) }, clock.t);
        else if (r < 0.25) table.act(b, 'fold', {}, clock.t);
        else if (r < 0.85 || !v.act.canRaise) table.act(b, 'call', {}, clock.t);
        else table.act(b, 'raise', { to: r < 0.9 ? v.act.maxTo : v.act.minTo }, clock.t);
      } else if (v.phase === 'wait' && Math.random() < 0.01) table.act(b, 'rebuy', {}, clock.t);
    }
    const phase = table.phase;
    if (phase === 'pre' && last !== 'pre') {
      hands++;
      startChips = table.seats.reduce((n: number, x: any) => n + (x && x.inHand ? x.stack + x.total : 0), 0);
      startRake = table.raked;
      startSeats = table.seats.filter((x: any) => x && x.inHand).length;
    }
    // chips are conserved inside a hand (players cashing out mid-hand take their stack with them, so skip those)
    if (phase === 'show' && last !== 'show') {
      if (table.winners.some((x: any) => x.hand)) showdowns++;
      const gone = table.seats.some((s: any) => s && s.gone) || table.seats.filter((x: any) => x && x.inHand).length !== startSeats;
      const stacks = table.seats.reduce((n: number, x: any) => n + (x && x.inHand ? x.stack : 0), 0); // the pot has been paid out into stacks by now
      if (!gone && stacks + (table.raked - startRake) !== startChips) leaks++;
    }
    idle = table.hands === lastHands ? idle + 1 : 0;
    lastHands = table.hands;
    maxIdle = Math.max(maxIdle, idle);
    last = phase;
    clock.t += 100;
    table.tick(clock.t);
  }
  check(`${hands} hands with random players joining, leaving and going all-in: ${showdowns} showdowns`, hands >= 3000 && showdowns > 300, `hands ${hands}`);
  check('chips are never created or lost inside a hand (side pots and rake add up)', leaks === 0, `leaks ${leaks}`);
  check('the game never stalls for more than a minute', maxIdle < 600, `maxIdle ${maxIdle}`);
  for (const b of bots) table.leave(b, clock.t);
  run(table, clock, 30000);
  check('everyone gets their stack back when they leave', host.totalHeld() === 0, `held ${host.totalHeld()}`);
  const net = bots.reduce((n, b) => n + b.money - 1e7, 0);
  console.log(`       (random-play bots ended ${net >= 0 ? 'up' : 'down'} $${Math.abs(net).toLocaleString()} against the NPCs; rake taken $${table.raked.toLocaleString()})`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
