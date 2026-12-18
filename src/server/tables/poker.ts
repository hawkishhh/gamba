// Texas hold'em, $1/$2 blinds, up to six seats. You sit down with up to $100
// from your wallet; that stack is all you can lose in a hand. NPCs fill empty
// seats so there is always a game, and they play a loose, cautious style
// rather than a perfect one.

import { bestHand, newShoe } from '../../shared/cards';
import { POKER_BB, POKER_BUYIN, POKER_MIN_BUYIN, POKER_SB, POKER_SEATS } from '../../shared/games';
import { BARRED_MSG, NPC_NAMES, Table, pick, type Host, type TP } from './base';

interface Seat {
  key: string;
  name: string;
  npc: boolean;
  stack: number;
  /** wallet money this seat has brought to the table (humans) */
  bought: number;
  /** chips in front of them this betting round / this whole hand */
  bet: number;
  total: number;
  folded: boolean;
  allin: boolean;
  inHand: boolean;
  acted: boolean;
  cards: number[];
  last: string;
  show: boolean;
  gone: boolean;
  /** NPC only: how picky they are about the hands they play */
  tight: number;
}

type Phase = 'wait' | 'pre' | 'flop' | 'turn' | 'river' | 'show';

/** Chance of beating one random hand, estimated by dealing out the rest many times. */
export function equity(hole: number[], board: number[], samples = 90): number {
  const used = new Set([...hole, ...board]);
  const deck: number[] = [];
  for (let c = 0; c < 52; c++) if (!used.has(c)) deck.push(c);
  const need = 2 + (5 - board.length);
  let score = 0;
  for (let n = 0; n < samples; n++) {
    for (let i = 0; i < need; i++) {
      const j = i + Math.floor(Math.random() * (deck.length - i));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    const full = [...board, ...deck.slice(2, need)];
    const mine = bestHand([...hole, ...full]).score;
    const theirs = bestHand([deck[0], deck[1], ...full]).score;
    score += mine > theirs ? 1 : mine === theirs ? 0.5 : 0;
  }
  return score / samples;
}

/** Split the money into a main pot and side pots when players are all-in for different amounts. */
export function buildPots(players: { id: number; total: number; folded: boolean }[]): { amount: number; eligible: number[] }[] {
  const levels = [...new Set(players.filter((p) => !p.folded && p.total > 0).map((p) => p.total))].sort((a, b) => a - b);
  const pots: { amount: number; eligible: number[] }[] = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    for (const p of players) amount += Math.min(p.total, level) - Math.min(p.total, prev);
    pots.push({ amount, eligible: players.filter((p) => !p.folded && p.total >= level).map((p) => p.id) });
    prev = level;
  }
  // money put in by players who folded above the highest live bet stays in the last pot
  let extra = 0;
  for (const p of players) extra += Math.max(0, p.total - prev);
  if (extra && pots.length) pots[pots.length - 1].amount += extra;
  return pots;
}

export class Poker extends Table {
  private seats: (Seat | null)[] = new Array(POKER_SEATS).fill(null);
  private button = -1;
  private phase: Phase = 'wait';
  private board: number[] = [];
  private deck: number[] = [];
  private turn = -1;
  private turnEnds = 0;
  private currentBet = 0;
  private minRaise = POKER_BB;
  private sawFlop = false;
  private winners: { name: string; amt: number; hand: string }[] = [];
  private hands = 0;
  /** chips taken by the house (for the simulator's bookkeeping) */
  raked = 0;

  constructor(host: Host, key: string) {
    super(host, key, 'poker');
  }

  // ---------------------------------------------------------------- helpers

  private live() {
    return this.seats.filter((s) => s && s.inHand && !s.folded) as Seat[];
  }
  private seatIndex(key: string) {
    return this.seats.findIndex((s) => s && !s.npc && s.key === key);
  }
  private pot() {
    return this.seats.reduce((n, s) => n + (s ? s.total : 0), 0);
  }
  private nextSeat(from: number, ok: (s: Seat) => boolean): number {
    for (let k = 1; k <= POKER_SEATS; k++) {
      const i = (from + k) % POKER_SEATS;
      const s = this.seats[i];
      if (s && ok(s)) return i;
    }
    return -1;
  }

  private manageNpcs() {
    const humans = this.seats.filter((s) => s && !s.npc && !s.gone).length;
    const npcs = this.seats.filter((s) => s && s.npc) as Seat[];
    const target = this.members.size > 0 ? Math.max(0, 4 - humans) : npcs.length;
    for (let n = npcs.length; n < target; n++) {
      const empty = this.seats.map((s, i) => (s ? -1 : i)).filter((i) => i >= 0);
      if (!empty.length) break;
      const taken = new Set(this.seats.filter(Boolean).map((s) => s!.name));
      const name = pick(NPC_NAMES.filter((x) => !taken.has(x)));
      this.seats[pick(empty)] = this.newSeat('npc:' + name, name, true, 60 + Math.floor(Math.random() * 61));
    }
    if (npcs.length > target) {
      const i = this.seats.findIndex((s) => s && s.npc && !s.inHand);
      if (i >= 0) this.seats[i] = null;
    }
  }

  private newSeat(key: string, name: string, npc: boolean, stack: number): Seat {
    return { key, name, npc, stack, bought: npc ? 0 : stack, bet: 0, total: 0, folded: false, allin: false, inHand: false, acted: false, cards: [], last: '', show: false, gone: false, tight: (Math.random() - 0.5) * 0.1 };
  }

  // ---------------------------------------------------------------- joining

  protected onJoin(_p: TP, now: number) {
    this.maybeStart(now);
  }

  protected onLeave(p: TP, now: number) {
    this.standUp(p.key, now);
  }

  /** Cash a player out. Mid-hand, their cards are folded and what they've bet stays in the pot. */
  private standUp(key: string, now: number) {
    const i = this.seatIndex(key);
    if (i < 0) return;
    const seat = this.seats[i]!;
    this.host.settle(key, seat.bought, seat.stack);
    seat.bought = 0;
    seat.stack = 0;
    if (!seat.inHand || this.phase === 'wait' || this.phase === 'show') {
      this.seats[i] = null;
      return;
    }
    seat.gone = true;
    if (!seat.folded) {
      seat.folded = true;
      seat.last = 'Left';
      if (this.live().length === 1) this.winByFold(now);
      else if (this.turn === i) this.moveOn(i, now);
    }
  }

  protected onAction(p: TP, a: string, m: Record<string, unknown>, now: number) {
    const mine = this.seatIndex(p.key);
    if (a === 'sit') {
      if (mine >= 0) return;
      if (this.host.barred(p)) return this.toast(p, BARRED_MSG);
      if (p.money < POKER_MIN_BUYIN) return this.toast(p, `You need at least $${POKER_MIN_BUYIN} to sit down.`);
      let i = this.seats.findIndex((s) => !s);
      if (i < 0) i = this.seats.findIndex((s) => s && s.npc && !s.inHand); // an NPC gives up their chair
      if (i < 0) return this.toast(p, 'The table is full right now. Try again after this hand.');
      const buy = Math.min(POKER_BUYIN, p.money);
      if (!this.host.take(p, buy)) return;
      this.seats[i] = this.newSeat(p.key, p.name, false, buy);
      this.maybeStart(now);
      this.push(now);
    } else if (a === 'unsit') {
      this.standUp(p.key, now);
      this.push(now);
    } else if (a === 'rebuy') {
      const seat = this.seats[mine];
      if (!seat || (seat.inHand && !seat.folded && this.phase !== 'wait' && this.phase !== 'show')) return;
      const add = Math.min(POKER_BUYIN - seat.stack, p.money);
      if (add <= 0 || !this.host.take(p, add)) return;
      seat.stack += add;
      seat.bought += add;
      this.push(now);
    } else if (a === 'fold' || a === 'check' || a === 'call' || a === 'raise') {
      if (mine < 0 || this.turn !== mine) return;
      if (!this.doAct(mine, a, Number(m.to) || 0)) return;
      this.moveOn(mine, now);
    }
  }

  // ------------------------------------------------------------------- hand

  private maybeStart(now: number) {
    if (this.phase !== 'wait' || this.stepPending) return;
    this.manageNpcs();
    if (this.members.size > 0 && this.seats.filter((s) => s && s.stack > 0).length >= 2) this.after(now, this.pace(2600, 1200), (t) => this.startHand(t));
  }

  private startHand(now: number) {
    this.manageNpcs();
    const players = this.seats.filter((s) => s && s.stack > 0) as Seat[];
    if (players.length < 2 || this.members.size === 0) {
      this.phase = 'wait';
      this.push(now);
      return;
    }
    this.hands++;
    this.deck = newShoe(1);
    this.board = [];
    this.winners = [];
    this.sawFlop = false;
    for (const s of this.seats) {
      if (!s) continue;
      const playing = s.stack > 0;
      Object.assign(s, { bet: 0, total: 0, folded: false, allin: false, inHand: playing, acted: false, cards: playing ? [this.deck.pop()!, this.deck.pop()!] : [], last: '', show: false });
    }
    const inHand = (s: Seat) => s.inHand;
    this.button = this.nextSeat(this.button, inHand);
    // heads-up, the button posts the small blind
    const sb = players.length === 2 ? this.button : this.nextSeat(this.button, inHand);
    const bb = this.nextSeat(sb, inHand);
    this.post(sb, POKER_SB, 'Small blind');
    this.post(bb, POKER_BB, 'Big blind');
    this.currentBet = POKER_BB;
    this.minRaise = POKER_BB;
    this.phase = 'pre';
    this.turn = -1;
    this.push(now);
    this.after(now, this.pace(900, 350), (t) => this.moveOn(bb, t));
  }

  private post(i: number, amt: number, label: string) {
    const s = this.seats[i]!;
    const pay = Math.min(s.stack, amt);
    s.stack -= pay;
    s.bet += pay;
    s.total += pay;
    s.last = label;
    if (s.stack === 0) s.allin = true;
  }

  /** After seat `from` has acted: whose turn is it, or is the betting round over? */
  private moveOn(from: number, now: number) {
    this.cancelStep();
    this.turnEnds = 0;
    if (this.live().length === 1) return this.winByFold(now);
    const next = this.nextSeat(from, (s) => s.inHand && !s.folded && !s.allin && (!s.acted || s.bet < this.currentBet));
    if (next < 0) return this.endRound(now);
    this.turn = next;
    const seat = this.seats[next]!;
    if (seat.npc) this.after(now, this.pace(900 + Math.random() * 1500, 300), (t) => this.npcAct(next, t));
    else this.turnEnds = now + 25000;
    this.push(now);
  }

  /** Apply one action. `to` is the total bet to raise to. Returns false if it isn't legal. */
  private doAct(i: number, a: string, to: number): boolean {
    const s = this.seats[i]!;
    const owe = this.currentBet - s.bet;
    if (a === 'check') {
      if (owe > 0) return false;
      s.last = 'Check';
    } else if (a === 'fold') {
      s.folded = true;
      s.last = 'Fold';
    } else if (a === 'call') {
      if (owe <= 0) return false;
      const pay = Math.min(owe, s.stack);
      s.stack -= pay;
      s.bet += pay;
      s.total += pay;
      s.last = s.stack === 0 ? 'All in' : `Call $${pay}`;
    } else if (a === 'raise') {
      const max = s.bet + s.stack;
      to = Math.min(Math.floor(to), max);
      // a raise must be at least the size of the last one, unless it's all the chips you have
      if (to <= this.currentBet || (to < this.currentBet + this.minRaise && to < max)) return false;
      const pay = to - s.bet;
      s.stack -= pay;
      s.total += pay;
      s.bet = to;
      if (to - this.currentBet >= this.minRaise) this.minRaise = to - this.currentBet;
      s.last = s.stack === 0 ? 'All in' : this.currentBet === 0 ? `Bet $${to}` : `Raise to $${to}`;
      this.currentBet = to;
      for (const o of this.live()) if (o !== s) o.acted = false; // everyone else gets to respond
    } else return false;
    if (s.stack === 0 && !s.folded) s.allin = true;
    s.acted = true;
    return true;
  }

  private endRound(now: number) {
    this.turn = -1;
    for (const s of this.seats)
      if (s) {
        s.bet = 0;
        s.acted = false;
        if (s.inHand && !s.folded && !s.allin) s.last = '';
      }
    this.currentBet = 0;
    this.minRaise = POKER_BB;
    if (this.phase === 'river') return this.showdown(now);
    if (this.phase === 'pre') {
      this.phase = 'flop';
      this.board.push(this.deck.pop()!, this.deck.pop()!, this.deck.pop()!);
      this.sawFlop = true;
    } else {
      this.phase = this.phase === 'flop' ? 'turn' : 'river';
      this.board.push(this.deck.pop()!);
    }
    this.push(now);
    // with at most one player still able to bet, the rest of the board just runs out
    const canBet = this.live().filter((s) => !s.allin).length;
    if (canBet <= 1) this.after(now, this.pace(1500, 600), (t) => this.endRound(t));
    else this.after(now, this.pace(1000, 400), (t) => this.moveOn(this.button, t));
  }

  private rake() {
    // the house takes 5% (at most $5) of pots that reach the flop
    return this.sawFlop ? Math.min(5, Math.floor(this.pot() * 0.05)) : 0;
  }

  private winByFold(now: number) {
    this.cancelStep();
    this.turn = -1;
    this.turnEnds = 0;
    const w = this.live()[0];
    const rake = this.rake();
    const amt = this.pot() - rake;
    this.raked += rake;
    w.stack += amt;
    this.winners = [{ name: w.name, amt, hand: '' }];
    this.finish(now, this.pace(2600, 1300));
  }

  private showdown(now: number) {
    const live = this.live();
    for (const s of live) s.show = true;
    const ids = this.seats.map((s, i) => ({ s, i })).filter((x) => x.s && x.s.inHand);
    const pots = buildPots(ids.map((x) => ({ id: x.i, total: x.s!.total, folded: x.s!.folded })));
    let rake = this.rake();
    this.raked += rake;
    const best = new Map<number, { score: number; name: string }>();
    for (const x of ids) if (!x.s!.folded) best.set(x.i, bestHand([...x.s!.cards, ...this.board]));
    const won = new Map<number, number>();
    for (const pot of pots) {
      const take = Math.min(rake, pot.amount);
      rake -= take;
      const amount = pot.amount - take;
      const top = Math.max(...pot.eligible.map((i) => best.get(i)!.score));
      const winners = pot.eligible.filter((i) => best.get(i)!.score === top);
      const share = Math.floor(amount / winners.length);
      let odd = amount - share * winners.length;
      // odd chips go to the first winner left of the button
      const order = [...winners].sort((a, b) => ((a - this.button - 1 + POKER_SEATS) % POKER_SEATS) - ((b - this.button - 1 + POKER_SEATS) % POKER_SEATS));
      for (const i of order) {
        won.set(i, (won.get(i) ?? 0) + share + (odd > 0 ? 1 : 0));
        if (odd > 0) odd--;
      }
    }
    this.winners = [];
    for (const [i, amt] of won) {
      const s = this.seats[i]!;
      s.stack += amt;
      this.winners.push({ name: s.name, amt, hand: best.get(i)!.name });
      if (!s.npc && amt - s.total >= 50) this.host.pop(s.key, `Poker +$${amt - s.total}`, true);
    }
    this.winners.sort((a, b) => b.amt - a.amt);
    this.finish(now, this.pace(5500, 2600));
  }

  private finish(now: number, pause: number) {
    this.phase = 'show';
    this.push(now);
    this.after(now, pause, (t) => {
      this.phase = 'wait';
      this.board = [];
      this.winners = [];
      this.seats = this.seats.map((s) => {
        if (!s) return null;
        Object.assign(s, { inHand: false, cards: [], bet: 0, total: 0, folded: false, allin: false, last: '', show: false });
        if (s.gone || (s.npc && s.stack < POKER_BB * 2)) return null;
        if (!s.npc && s.stack === 0) {
          // busted: the chair is freed; sitting again buys back in
          this.host.settle(s.key, s.bought, 0);
          const m = this.memberByKey(s.key);
          if (m) this.toast(m, "You're out of chips. Sit down again to buy back in.");
          return null;
        }
        return s;
      });
      this.push(t);
      this.maybeStart(t);
    });
  }

  // -------------------------------------------------------------------- NPC

  private npcAct(i: number, now: number) {
    if (this.turn !== i) return;
    const s = this.seats[i]!;
    const owe = this.currentBet - s.bet;
    const pot = this.pot();
    const opponents = this.live().length - 1;
    let e = equity(s.cards, this.board);
    if (this.phase !== 'pre') e = e ** (1 + 0.45 * (opponents - 1)); // more opponents, more ways to be beaten
    const t = s.tight;
    let a = owe > 0 ? 'fold' : 'check';
    let to = 0;
    const raiseBy = (frac: number) => Math.min(s.bet + s.stack, this.currentBet + Math.max(this.minRaise, Math.round(pot * frac)));
    if (this.phase === 'pre') {
      const facingRaise = this.currentBet > POKER_BB;
      if (!facingRaise) {
        if (e > 0.6 + t && Math.random() < 0.75) [a, to] = ['raise', Math.min(s.bet + s.stack, POKER_BB * 3)];
        else if (owe === 0) a = 'check';
        else if (e > 0.42 + t) a = 'call';
      } else if (e > 0.69 + t && Math.random() < 0.35) [a, to] = ['raise', raiseBy(1)];
      else if (e > 0.52 + t + (owe / (s.stack + owe)) * 0.3) a = 'call';
    } else if (owe === 0) {
      if (e > 0.62 + t && Math.random() < 0.8) [a, to] = ['raise', raiseBy(0.6)];
      else if (Math.random() < 0.07) [a, to] = ['raise', raiseBy(0.5)]; // the occasional bluff
    } else {
      const odds = owe / (pot + owe);
      if (e > 0.8 + t && Math.random() < 0.5) [a, to] = ['raise', raiseBy(1)];
      else if (e > odds + 0.1 + t && !(owe > s.stack * 0.6 && e < 0.7)) a = 'call';
    }
    if (!this.doAct(i, a, to)) this.doAct(i, owe > 0 ? 'call' : 'check', 0) || this.doAct(i, 'fold', 0);
    this.moveOn(i, now);
  }

  tick(now: number) {
    this.runStep(now);
    if (this.turn >= 0 && this.turnEnds && now >= this.turnEnds) {
      // out of time: check if that's free, otherwise fold
      const i = this.turn;
      const s = this.seats[i]!;
      this.doAct(i, this.currentBet - s.bet > 0 ? 'fold' : 'check', 0);
      this.moveOn(i, now);
    }
    if (this.phase === 'wait' && !this.stepPending && this.members.size > 0) this.maybeStart(now);
  }

  view(p: TP, now: number): object {
    const mine = this.seatIndex(p.key);
    const me = this.seats[mine];
    const myTurn = mine >= 0 && this.turn === mine;
    return {
      phase: this.phase,
      hand: this.hands,
      left: this.turnEnds ? Math.max(0, this.turnEnds - now) : 0,
      board: this.board,
      pot: this.pot(),
      button: this.button,
      turn: this.turn,
      mySeat: mine,
      seats: this.seats.map((s) =>
        s
          ? {
              name: s.name,
              npc: s.npc,
              me: s === me,
              stack: s.stack,
              bet: s.bet,
              folded: s.folded,
              allin: s.allin,
              inHand: s.inHand,
              last: s.last,
              cards: s === me || s.show ? s.cards : s.inHand && !s.folded ? [-1, -1] : [],
            }
          : null,
      ),
      my: me && me.inHand && me.cards.length ? { hand: this.board.length >= 3 ? bestHand([...me.cards, ...this.board]).name : '' } : null,
      act: myTurn && me ? { owe: Math.min(this.currentBet - me.bet, me.stack), minTo: Math.min(this.currentBet + this.minRaise, me.bet + me.stack), maxTo: me.bet + me.stack, canRaise: me.bet + me.stack > this.currentBet } : null,
      winners: this.winners,
      wallet: p.money,
      quick: this.quick,
      solo: this.solo(),
    };
  }

  get active() {
    return this.members.size > 0 || this.seats.some((s) => s && !s.npc);
  }

  /** For the simulator: every chip currently on the table. */
  chips() {
    return this.seats.reduce((n, s) => n + (s ? s.stack + s.total : 0), 0);
  }
}
