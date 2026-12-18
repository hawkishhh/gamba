// Craps and plinko.

import { CHIPS, CRAPS_MAX, CRAPS_SPOTS, PLINKO_BETS, PLINKO_MULT, PLINKO_ROWS } from '../../shared/games';
import { BARRED_MSG, Table, type Host, type TP } from './base';

// =================================================================== craps
// A simplified table: Pass / Don't Pass on the shooter, plus two one-roll
// bets (Field and Any 7) that can be made before every roll.

interface CBet {
  key: string;
  spot: string;
  amt: number;
}

/** What a one-roll bet pays back (stake included) for a dice total. */
export function crapsOneRoll(spot: string, sum: number): number {
  if (spot === 'any7') return sum === 7 ? 5 : 0; // pays 4 to 1
  if (spot === 'field') return sum === 2 ? 3 : sum === 12 ? 4 : [3, 4, 9, 10, 11].includes(sum) ? 2 : 0;
  return 0;
}

export class Craps extends Table {
  private phase: 'bet' | 'roll' | 'show' = 'bet';
  private ends = 0;
  private point = 0;
  private dice: [number, number] = [3, 4];
  private bets: CBet[] = [];
  private msg = 'Place your bets';
  private won = new Map<string, number>();
  private rolls = 0;

  constructor(host: Host, key: string) {
    super(host, key, 'craps');
  }

  protected onAction(p: TP, a: string, m: Record<string, unknown>, now: number) {
    if (this.phase !== 'bet') return;
    if (a === 'bet') {
      const spot = String(m.spot);
      const amt = Number(m.amt);
      if (!CRAPS_SPOTS.includes(spot) || !CHIPS.includes(amt)) return;
      if (this.host.barred(p)) return this.toast(p, BARRED_MSG);
      if ((spot === 'pass' || spot === 'dont') && this.point) return this.toast(p, 'Pass and Don\'t Pass open again after this point is settled.');
      const mine = this.bets.find((b) => b.key === p.key && b.spot === spot);
      if ((mine?.amt ?? 0) + amt > CRAPS_MAX) return this.toast(p, `The limit is $${CRAPS_MAX} per bet.`);
      if (!this.host.take(p, amt)) return this.toast(p, "You can't cover that bet.");
      if (mine) mine.amt += amt;
      else this.bets.push({ key: p.key, spot, amt });
      if (!this.ends) this.ends = now + 12000;
      this.push(now);
    } else if (a === 'clear') {
      // line bets are locked in once a point is on
      const mine = this.bets.filter((b) => b.key === p.key && !(this.point && (b.spot === 'pass' || b.spot === 'dont')));
      const sum = mine.reduce((n, b) => n + b.amt, 0);
      if (!sum) return;
      this.host.settle(p.key, sum, sum);
      this.bets = this.bets.filter((b) => !mine.includes(b));
      if (!this.bets.length) this.ends = 0;
      this.push(now);
    } else if (a === 'go') {
      if (this.solo() && this.bets.some((b) => b.key === p.key)) this.ends = now;
    }
  }

  tick(now: number) {
    if (this.phase === 'bet') {
      if (!this.ends || now < this.ends) return;
      if (!this.bets.length) {
        this.ends = 0;
        return;
      }
      this.dice = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
      this.rolls++;
      this.phase = 'roll';
      this.ends = now + 2300;
      this.push(now);
    } else if (this.phase === 'roll') {
      if (now < this.ends) return;
      this.resolve();
      this.phase = 'show';
      this.ends = now + this.pace(3200, 1600);
      this.push(now);
    } else {
      if (now < this.ends) return;
      this.phase = 'bet';
      this.won.clear();
      // a point with nobody riding on it means nothing: start a fresh come-out
      if (this.point && !this.bets.some((b) => b.spot === 'pass' || b.spot === 'dont')) {
        this.point = 0;
        this.msg = 'Place your bets';
      }
      // with a point on, the shooter keeps rolling whether or not anyone adds bets
      this.ends = this.bets.length ? now + 8000 : 0;
      if (!this.point && !this.bets.length) this.msg = 'Place your bets';
      this.push(now);
    }
  }

  private resolve() {
    const sum = this.dice[0] + this.dice[1];
    const staked = new Map<string, number>();
    const back = new Map<string, number>();
    const keep: CBet[] = [];
    const settle = (b: CBet, mult: number) => {
      staked.set(b.key, (staked.get(b.key) ?? 0) + b.amt);
      back.set(b.key, (back.get(b.key) ?? 0) + b.amt * mult);
    };
    let passResult: number | null = null; // multiplier for pass bets, or null if they ride
    let dontResult: number | null = null;
    if (!this.point) {
      if (sum === 7 || sum === 11) {
        passResult = 2;
        dontResult = 0;
        this.msg = `${sum}! Pass line wins`;
      } else if (sum === 2 || sum === 3 || sum === 12) {
        passResult = 0;
        dontResult = sum === 12 ? 1 : 2; // 12 is a push for Don't Pass
        this.msg = `Craps ${sum}. Pass line loses`;
      } else {
        this.point = sum;
        this.msg = `The point is ${sum}`;
      }
    } else if (sum === this.point) {
      passResult = 2;
      dontResult = 0;
      this.msg = `${sum}! Point made, Pass wins`;
      this.point = 0;
    } else if (sum === 7) {
      passResult = 0;
      dontResult = 2;
      this.msg = "Seven out. Don't Pass wins";
      this.point = 0;
    } else this.msg = `Rolled ${sum}. Point is still ${this.point}`;

    for (const b of this.bets) {
      if (b.spot === 'pass') passResult === null ? keep.push(b) : settle(b, passResult);
      else if (b.spot === 'dont') dontResult === null ? keep.push(b) : settle(b, dontResult);
      else settle(b, crapsOneRoll(b.spot, sum));
    }
    this.bets = keep;
    this.won.clear();
    for (const [key, st] of staked) {
      const ret = back.get(key) ?? 0;
      this.host.settle(key, st, ret);
      this.won.set(key, ret - st);
      if (ret - st >= 50) this.host.pop(key, `Craps +$${ret - st}`, true);
    }
  }

  view(p: TP, now: number): object {
    const mine: Record<string, number> = {};
    const others: Record<string, number> = {};
    for (const b of this.bets) {
      const bag = b.key === p.key ? mine : others;
      bag[b.spot] = (bag[b.spot] ?? 0) + b.amt;
    }
    return {
      phase: this.phase,
      left: this.ends ? Math.max(0, this.ends - now) : 0,
      point: this.point,
      dice: this.dice,
      rolls: this.rolls,
      msg: this.msg,
      mine,
      others,
      won: this.phase === 'show' ? (this.won.get(p.key) ?? null) : null,
      solo: this.solo(),
      quick: this.quick,
    };
  }

  get active() {
    return this.members.size > 0 || this.phase !== 'bet' || this.bets.length > 0;
  }
}

// ================================================================== plinko

export class Plinko extends Table {
  private last = new Map<string, number>();

  constructor(host: Host, key: string) {
    super(host, key, 'plinko');
  }

  protected onAction(p: TP, a: string, m: Record<string, unknown>, now: number) {
    if (a !== 'drop') return;
    const bet = Number(m.bet);
    if (!PLINKO_BETS.includes(bet)) return;
    if (now - (this.last.get(p.key) ?? 0) < 450) return;
    if (this.host.barred(p)) return this.toast(p, BARRED_MSG);
    if (!this.host.take(p, bet)) return this.toast(p, "You can't cover that bet.");
    this.last.set(p.key, now);
    const path: number[] = [];
    for (let i = 0; i < PLINKO_ROWS; i++) path.push(Math.random() < 0.5 ? 0 : 1);
    const bin = path.reduce((n, b) => n + b, 0);
    const win = Math.round(bet * PLINKO_MULT[bin]);
    this.host.settle(p.key, bet, win);
    // everyone at the machine watches every ball fall
    for (const mem of this.members) this.ev({ e: 'ball', who: p.name, me: mem === p, path, bin, win, bet }, mem);
    if (PLINKO_MULT[bin] >= 8) this.host.pop(p.key, `Plinko +$${win - bet}`, true);
  }

  tick() {}

  view(): object {
    return { mult: PLINKO_MULT, bets: PLINKO_BETS };
  }

  get active() {
    return false;
  }
}
