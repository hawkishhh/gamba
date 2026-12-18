// Games that run in rounds everyone bets on together: place bets, watch it
// play out, get paid. Roulette, the prize wheel, the horse races and the
// arm-wrestling bouts all work this way.

import {
  ARM_STAKES,
  CHIPS,
  GAME_NAMES,
  ROULETTE_OUTSIDE,
  WHEEL_SEGMENTS,
  WHEEL_SPOTS,
  rouletteReturn,
  rouletteSpotValid,
  type GameKind,
} from '../../shared/games';
import { BARRED_MSG, NPC_NAMES, Table, pick, type Host, type TP } from './base';

interface Bet {
  key: string;
  name: string;
  spot: string;
  amt: number;
  npc?: boolean;
}

export abstract class RoundTable extends Table {
  phase: string = 'bet';
  /** when the current phase ends (0 = waiting for a first bet) */
  protected ends = 0;
  protected ranAt = 0;
  protected bets: Bet[] = [];
  protected result: unknown = null;
  /** each player's net win or loss in the round that just finished */
  protected won = new Map<string, number>();
  protected feed: string[] = [];
  private nextNpcAt = 0;

  protected abstract betMs: number;
  protected abstract resultMs: number;
  protected abstract maxSpot: number;
  protected abstract maxTotal: number;
  /** rounds keep running while anyone is watching, even with no bets */
  protected autoCycle = false;

  protected abstract validSpot(spot: string): boolean;
  protected abstract draw(): unknown;
  protected abstract runMs(result: unknown): number;
  /** total paid back for a bet (stake included); 0 if it lost */
  protected abstract returns(spot: string, amt: number, result: unknown): number;
  protected abstract spotName(spot: string): string;
  protected abstract npcSpot(): string;
  protected extra(_now: number): object {
    return {};
  }
  protected newRound(_now: number) {}
  protected settled(_result: unknown) {}

  protected onJoin(_p: TP, now: number) {
    if (this.autoCycle && this.phase === 'bet' && !this.ends) this.ends = now + this.betMs;
  }

  protected humanBets() {
    return this.bets.filter((b) => !b.npc);
  }

  protected refundAll() {
    const byKey = new Map<string, number>();
    for (const b of this.humanBets()) byKey.set(b.key, (byKey.get(b.key) ?? 0) + b.amt);
    for (const [key, amt] of byKey) this.host.settle(key, amt, amt);
    this.bets = [];
  }

  protected onAction(p: TP, a: string, m: Record<string, unknown>, now: number) {
    if (this.phase !== 'bet') return;
    if (a === 'bet') {
      const spot = String(m.spot);
      const amt = Number(m.amt);
      if (!this.validSpot(spot) || !CHIPS.includes(amt)) return;
      if (this.host.barred(p)) return this.toast(p, BARRED_MSG);
      const mine = this.bets.filter((b) => b.key === p.key && !b.npc);
      const onSpot = mine.find((b) => b.spot === spot);
      if ((onSpot?.amt ?? 0) + amt > this.maxSpot) return this.toast(p, `The limit is $${this.maxSpot} per bet.`);
      if (mine.reduce((n, b) => n + b.amt, 0) + amt > this.maxTotal) return this.toast(p, `The limit is $${this.maxTotal} per round.`);
      if (!this.host.take(p, amt)) return this.toast(p, "You can't cover that bet.");
      if (onSpot) onSpot.amt += amt;
      else this.bets.push({ key: p.key, name: p.name, spot, amt });
      if (!this.ends) this.ends = now + this.betMs;
      this.push(now);
    } else if (a === 'clear') {
      const sum = this.bets.filter((b) => b.key === p.key && !b.npc).reduce((n, b) => n + b.amt, 0);
      if (!sum) return;
      this.host.settle(p.key, sum, sum);
      this.bets = this.bets.filter((b) => b.npc || b.key !== p.key);
      if (!this.autoCycle && !this.humanBets().length) this.ends = 0;
      this.push(now);
    } else if (a === 'go') {
      // alone at the table: no need to wait out the countdown
      if (this.solo() && this.bets.some((b) => !b.npc && b.key === p.key)) this.ends = now;
    }
  }

  tick(now: number) {
    if (this.phase === 'bet') {
      if (!this.ends) return;
      if (now < this.ends) {
        // a little crowd betting, so the table feels alive
        if (now >= this.nextNpcAt && this.members.size > 0) {
          this.nextNpcAt = now + 1400 + Math.random() * 2600;
          if (Math.random() < 0.6 && this.bets.filter((b) => b.npc).length < 6) {
            const spot = this.npcSpot();
            const amt = pick([1, 5, 5, 5, 10, 25]);
            const name = pick(NPC_NAMES);
            this.bets.push({ key: 'npc', name, spot, amt, npc: true });
            this.feed = [...this.feed.slice(-3), `${name}: $${amt} on ${this.spotName(spot)}`];
            this.push(now);
          }
        }
        return;
      }
      if (!this.humanBets().length && !(this.autoCycle && this.members.size > 0)) {
        this.ends = 0;
        this.bets = [];
        this.feed = [];
        return;
      }
      this.result = this.draw();
      this.phase = 'run';
      this.ranAt = now;
      this.ends = now + this.runMs(this.result);
      this.push(now);
    } else if (this.phase === 'run') {
      if (now < this.ends) return;
      const staked = new Map<string, number>();
      const back = new Map<string, number>();
      for (const b of this.humanBets()) {
        staked.set(b.key, (staked.get(b.key) ?? 0) + b.amt);
        back.set(b.key, (back.get(b.key) ?? 0) + this.returns(b.spot, b.amt, this.result));
      }
      this.won.clear();
      for (const [key, st] of staked) {
        const ret = back.get(key) ?? 0;
        this.host.settle(key, st, ret);
        this.won.set(key, ret - st);
        if (ret - st >= 50) this.host.pop(key, `${GAME_NAMES[this.game]} +$${ret - st}`, true);
      }
      this.settled(this.result);
      this.phase = 'result';
      this.ends = now + this.resultMs;
      this.push(now);
    } else if (this.phase === 'result') {
      if (now < this.ends) return;
      this.phase = 'bet';
      this.bets = [];
      this.result = null;
      this.feed = [];
      this.won.clear();
      this.newRound(now);
      this.ends = this.autoCycle && this.members.size > 0 ? now + this.betMs : 0;
      this.push(now);
    }
  }

  view(p: TP, now: number): object {
    const mine: Record<string, number> = {};
    const others: Record<string, number> = {};
    for (const b of this.bets) {
      const bag = !b.npc && b.key === p.key ? mine : others;
      bag[b.spot] = (bag[b.spot] ?? 0) + b.amt;
    }
    return {
      phase: this.phase,
      left: this.ends ? Math.max(0, this.ends - now) : 0,
      ran: this.phase === 'run' ? now - this.ranAt : 0,
      mine,
      others,
      result: this.result,
      won: this.phase === 'result' ? (this.won.get(p.key) ?? null) : null,
      feed: this.feed,
      solo: this.solo(),
      lim: { spot: this.maxSpot, total: this.maxTotal },
      ...this.extra(now),
    };
  }

  get active() {
    return this.members.size > 0 || this.phase !== 'bet' || this.humanBets().length > 0;
  }
}

// ================================================================ roulette

export class Roulette extends RoundTable {
  protected betMs = 15000;
  protected resultMs = 5000;
  protected maxSpot = 100;
  protected maxTotal = 500;
  private history: number[] = [];

  constructor(host: Host, key: string) {
    super(host, key, 'roulette');
  }
  protected validSpot(spot: string) {
    return rouletteSpotValid(spot);
  }
  protected draw() {
    return Math.floor(Math.random() * 37);
  }
  protected runMs() {
    return 6500;
  }
  protected returns(spot: string, amt: number, result: unknown) {
    return amt * rouletteReturn(spot, result as number);
  }
  protected spotName(spot: string) {
    const names: Record<string, string> = { red: 'red', black: 'black', odd: 'odd', even: 'even', low: '1-18', high: '19-36', d1: '1st dozen', d2: '2nd dozen', d3: '3rd dozen', c1: 'column 1', c2: 'column 2', c3: 'column 3' };
    return names[spot] ?? spot.slice(1);
  }
  protected npcSpot() {
    return Math.random() < 0.7 ? pick(ROULETTE_OUTSIDE) : 'n' + Math.floor(Math.random() * 37);
  }
  protected settled(result: unknown) {
    this.history = [result as number, ...this.history].slice(0, 12);
  }
  protected extra() {
    return { history: this.history };
  }
}

// ============================================================= prize wheel

export class PrizeWheel extends RoundTable {
  protected betMs = 12000;
  protected resultMs = 4500;
  protected maxSpot = 100;
  protected maxTotal = 300;
  private history: string[] = [];

  constructor(host: Host, key: string) {
    super(host, key, 'wheel');
  }
  protected validSpot(spot: string) {
    return WHEEL_SPOTS.includes(spot);
  }
  protected draw() {
    return Math.floor(Math.random() * WHEEL_SEGMENTS.length);
  }
  protected runMs() {
    return 6000;
  }
  protected returns(spot: string, amt: number, result: unknown) {
    return WHEEL_SEGMENTS[result as number] === spot ? amt * Number(spot.slice(1)) : 0;
  }
  protected spotName(spot: string) {
    return spot;
  }
  protected npcSpot() {
    return pick(['x2', 'x2', 'x2', 'x3', 'x3', 'x7', 'x11', 'x22']);
  }
  protected settled(result: unknown) {
    this.history = [WHEEL_SEGMENTS[result as number], ...this.history].slice(0, 10);
  }
  protected extra() {
    return { history: this.history };
  }
}

// ============================================================= horse races

const HORSE_NAMES = ['Lucky Strike', 'Midnight Gravy', 'Sir Trots', 'Hay Fever', 'Dusty Biscuit', 'Neigh Sayer', 'Thunder Pants', 'Glue Factory', 'Maple Sizzle', 'Slow Poke', 'Pony Soprano', 'Gallop Poll', 'Mane Event', 'Stable Genius', 'Hoof Hearted', 'Oat Cuisine', 'Colt 45', 'Bit of Luck'];

function gauss() {
  return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
}

export interface Horse {
  name: string;
  odds: number;
  rating: number;
}

/** Six horses, with odds worked out by running the race 1,500 times in advance. */
export function makeField(): Horse[] {
  const names = [...HORSE_NAMES].sort(() => Math.random() - 0.5).slice(0, 6);
  const ratings = names.map(() => Math.random() * 1.9);
  const wins = new Array(6).fill(0);
  for (let n = 0; n < 1500; n++) wins[raceTimes(ratings).order[0]]++;
  return names.map((name, i) => {
    const p = Math.max(wins[i], 8) / 1500;
    const fair = 0.87 / p; // the house keeps about 13%
    const odds = Math.max(1.3, Math.min(40, fair < 5 ? Math.round(fair * 2) / 2 : Math.round(fair)));
    return { name, odds, rating: ratings[i] };
  });
}

export function raceTimes(ratings: number[]): { times: number[]; order: number[] } {
  const times = ratings.map((r) => 15.6 - r + gauss() * 0.85);
  const order = times.map((_, i) => i).sort((a, b) => times[a] - times[b]);
  return { times, order };
}

export class Races extends RoundTable {
  protected betMs = 30000;
  protected resultMs = 7000;
  protected maxSpot = 100;
  protected maxTotal = 300;
  protected autoCycle = true;
  private field: Horse[] = makeField();
  private raceNo = 1;

  constructor(host: Host, key: string) {
    super(host, key, 'race');
  }
  protected validSpot(spot: string) {
    return /^h[0-5]$/.test(spot);
  }
  protected draw() {
    const { times, order } = raceTimes(this.field.map((h) => h.rating));
    return {
      order,
      // each horse: finishing time, running style (early speed vs late kick), and a wobble seed
      run: times.map((t) => ({ t: Math.round(t * 100) / 100, k: 0.85 + Math.random() * 0.4, w: Math.random() * 6.28 })),
    };
  }
  protected runMs(result: unknown) {
    const r = result as { run: { t: number }[] };
    return Math.max(...r.run.map((h) => h.t)) * 1000 + 1500;
  }
  protected returns(spot: string, amt: number, result: unknown) {
    const i = Number(spot[1]);
    return (result as { order: number[] }).order[0] === i ? Math.floor(amt * this.field[i].odds) : 0;
  }
  protected spotName(spot: string) {
    return this.field[Number(spot[1])].name;
  }
  protected npcSpot() {
    return 'h' + Math.floor(Math.random() * 6);
  }
  protected newRound() {
    this.field = makeField();
    this.raceNo++;
  }
  protected extra() {
    return { horses: this.field.map((h) => ({ name: h.name, odds: h.odds })), raceNo: this.raceNo };
  }
}

// =========================================================== arm wrestling
// Two NPCs wrestle in bouts you can bet on. Two players can also challenge
// each other for a stake: winner takes both. (No side bets on player matches:
// a thrown match would be free money.)

interface Duelist {
  key: string;
  name: string;
}

export class ArmWrestling extends RoundTable {
  protected betMs = 18000;
  protected resultMs = 4500;
  protected maxSpot = 100;
  protected maxTotal = 100;
  protected autoCycle = true;
  private fighters = this.makeFighters();
  private challenge: (Duelist & { stake: number }) | null = null;
  private duel: { a: Duelist; b: Duelist; stake: number; x: number; startAt: number; endAt: number; winner: string | null; doneAt: number; dirty: boolean } | null = null;
  private lastTap = new Map<string, number>();

  constructor(host: Host, key: string) {
    super(host, key, 'arm');
  }

  private makeFighters() {
    const [a, b] = [...NPC_NAMES].sort(() => Math.random() - 0.5);
    const sa = 1 + Math.random() * 2;
    const sb = 1 + Math.random() * 2;
    const pa = sa / (sa + sb);
    const odds = (p: number) => Math.max(1.2, Math.round((0.92 / p) * 10) / 10);
    return { names: [a, b], p: pa, odds: [odds(pa), odds(1 - pa)] };
  }
  protected validSpot(spot: string) {
    return spot === 'a' || spot === 'b';
  }
  protected draw() {
    const w = Math.random() < this.fighters.p ? 0 : 1;
    const end = w === 0 ? 1 : -1;
    // the bar wobbles back and forth before the winner pins it
    const path: number[] = [0];
    for (let j = 1; j < 14; j++) {
      const f = j / 13;
      path.push(j === 13 ? end : Math.max(-0.85, Math.min(0.85, end * f ** 1.6 + (Math.random() - 0.5) * 0.9 * (1 - f))));
    }
    return { w, path };
  }
  protected runMs() {
    return 7000;
  }
  protected returns(spot: string, amt: number, result: unknown) {
    const w = (result as { w: number }).w;
    return (spot === 'a' ? 0 : 1) === w ? Math.floor(amt * this.fighters.odds[w]) : 0;
  }
  protected spotName(spot: string) {
    return this.fighters.names[spot === 'a' ? 0 : 1];
  }
  protected npcSpot() {
    return Math.random() < 0.5 ? 'a' : 'b';
  }
  protected newRound() {
    this.fighters = this.makeFighters();
  }

  protected onAction(p: TP, a: string, m: Record<string, unknown>, now: number) {
    if (a === 'challenge') {
      const stake = Number(m.stake);
      if (!ARM_STAKES.includes(stake) || this.duel) return;
      if (p.money < stake) return this.toast(p, "You can't cover that stake.");
      this.challenge = { key: p.key, name: p.name, stake };
      this.push(now);
    } else if (a === 'cancel') {
      if (this.challenge?.key === p.key) {
        this.challenge = null;
        this.push(now);
      }
    } else if (a === 'accept') {
      const c = this.challenge;
      if (!c || c.key === p.key || this.duel) return;
      if (this.phase !== 'bet') return this.toast(p, 'Wait for this bout to finish.');
      const challenger = this.memberByKey(c.key);
      if (!challenger) {
        this.challenge = null;
        return this.push(now);
      }
      if (p.money < c.stake) return this.toast(p, "You can't cover that stake.");
      if (!this.host.take(challenger, c.stake)) {
        this.challenge = null;
        this.toast(p, `${c.name} can't cover the stake any more.`);
        return this.push(now);
      }
      this.host.take(p, c.stake);
      this.refundAll(); // the NPC bout is called off to make room
      this.feed = [];
      this.challenge = null;
      this.phase = 'duel';
      this.ends = 0;
      this.duel = { a: { key: c.key, name: c.name }, b: { key: p.key, name: p.name }, stake: c.stake, x: 0, startAt: now + 3000, endAt: now + 3000 + 15000, winner: null, doneAt: 0, dirty: false };
      this.push(now);
    } else if (a === 'tap') {
      const d = this.duel;
      if (!d || d.winner !== null || now < d.startAt) return;
      const side = p.key === d.a.key ? 1 : p.key === d.b.key ? -1 : 0;
      if (!side) return;
      // nobody taps faster than about 20 times a second by hand
      if (now - (this.lastTap.get(p.key) ?? 0) < 45) return;
      this.lastTap.set(p.key, now);
      d.x += side * 0.04;
      d.dirty = true;
      if (Math.abs(d.x) >= 1) this.endDuel(now, d.x > 0 ? d.a.key : d.b.key);
    } else super.onAction(p, a, m, now);
  }

  private endDuel(now: number, winnerKey: string | 'draw') {
    const d = this.duel!;
    d.winner = winnerKey;
    d.doneAt = now + 4000;
    if (winnerKey === 'draw') {
      this.host.settle(d.a.key, d.stake, d.stake);
      this.host.settle(d.b.key, d.stake, d.stake);
    } else {
      const loser = winnerKey === d.a.key ? d.b : d.a;
      const winner = winnerKey === d.a.key ? d.a : d.b;
      this.host.settle(winner.key, d.stake, d.stake * 2);
      this.host.settle(loser.key, d.stake, 0);
      this.host.pop(winner.key, `Out-wrestled ${loser.name} +$${d.stake}`, true);
    }
    this.push(now);
  }

  protected onLeave(p: TP, now: number) {
    if (this.challenge?.key === p.key) this.challenge = null;
    const d = this.duel;
    if (d && d.winner === null && (d.a.key === p.key || d.b.key === p.key)) this.endDuel(now, d.a.key === p.key ? d.b.key : d.a.key); // walking away forfeits
  }

  tick(now: number) {
    const d = this.duel;
    if (!d) return super.tick(now);
    if (d.winner === null) {
      if (now >= d.endAt) this.endDuel(now, Math.abs(d.x) < 0.02 ? 'draw' : d.x > 0 ? d.a.key : d.b.key);
      else if (d.dirty) {
        d.dirty = false;
        this.push(now);
      }
    } else if (now >= d.doneAt) {
      this.duel = null;
      this.phase = 'bet';
      this.newRound();
      this.ends = this.members.size > 0 ? now + this.betMs : 0;
      this.push(now);
    }
  }

  protected extra(now: number) {
    const d = this.duel;
    return {
      fighters: this.fighters.names,
      odds: this.fighters.odds,
      challenge: this.challenge ? { name: this.challenge.name, stake: this.challenge.stake } : null,
      duel: d ? { a: d.a.name, b: d.b.name, stake: d.stake, x: d.x, startsIn: Math.max(0, d.startAt - now), left: Math.max(0, d.endAt - now), winner: d.winner === null ? null : d.winner === 'draw' ? 'draw' : d.winner === d.a.key ? d.a.name : d.b.name } : null,
    };
  }

  view(p: TP, now: number): object {
    const v = super.view(p, now) as Record<string, unknown>;
    const d = this.duel;
    v.myChallenge = this.challenge?.key === p.key;
    v.side = d ? (d.a.key === p.key ? 'a' : d.b.key === p.key ? 'b' : null) : null;
    return v;
  }

  get active() {
    return super.active || this.duel !== null;
  }
}

export function makeRoundTable(host: Host, key: string, game: GameKind): RoundTable | null {
  if (game === 'roulette') return new Roulette(host, key);
  if (game === 'wheel') return new PrizeWheel(host, key);
  if (game === 'race') return new Races(host, key);
  if (game === 'arm') return new ArmWrestling(host, key);
  return null;
}
