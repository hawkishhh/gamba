// Blackjack: five seats, a six-deck shoe, dealer stands on all 17s, blackjack
// pays 3 to 2, double on any two cards, split once. NPCs take a couple of
// seats and play a sensible but imperfect game. Anyone watching can "bet
// behind" a seated player's hand.

import { bjCard, bjValue, newShoe, rankOf } from '../../shared/cards';
import { BJ_CHIPS, BJ_MAX, BJ_MIN, BJ_SEATS } from '../../shared/games';
import { BARRED_MSG, NPC_NAMES, Table, pick, type Host, type TP } from './base';

interface Hand {
  cards: number[];
  bet: number;
  done: boolean;
  split?: boolean;
  res?: 'win' | 'lose' | 'push' | 'bj' | 'bust';
  /** total paid back, stake included */
  ret?: number;
}

interface Seat {
  key: string;
  name: string;
  npc: boolean;
  /** bet placed for the coming round */
  bet: number;
  hands: Hand[];
  behind: { key: string; amt: number }[];
  /** NPC only: money left, and when they'll get round to betting */
  bank: number;
  betAt: number;
  /** left mid-round: their hands just stand */
  gone: boolean;
}

const isNatural = (h: Hand) => h.cards.length === 2 && !h.split && bjValue(h.cards).total === 21;

export class Blackjack extends Table {
  private seats: (Seat | null)[] = new Array(BJ_SEATS).fill(null);
  private dealer: number[] = [];
  private hole = true;
  private phase: 'bet' | 'deal' | 'play' | 'dealer' | 'pay' = 'bet';
  private turn: { s: number; h: number } | null = null;
  private turnEnds = 0;
  private betEnds = 0;
  private shoe: number[] = [];
  private won = new Map<string, number>();

  constructor(host: Host, key: string) {
    super(host, key, 'blackjack');
  }

  // ---------------------------------------------------------------- helpers

  private card(): number {
    if (!this.shoe.length) this.shoe = newShoe(6);
    return this.shoe.pop()!;
  }
  private seatIndex(key: string) {
    return this.seats.findIndex((s) => s && !s.npc && s.key === key);
  }
  private humansSeated() {
    return this.seats.filter((s) => s && !s.npc && !s.gone) as Seat[];
  }
  private npcs() {
    return this.seats.filter((s) => s && s.npc) as Seat[];
  }

  private manageNpcs(now: number) {
    // broke NPCs leave; now and then one just wanders off
    this.seats = this.seats.map((s) => (s && s.npc && (s.bank < BJ_MIN || Math.random() < 0.06) ? null : s));
    const free = this.seats.filter((s) => !s).length;
    if (this.members.size > 0 && this.npcs().length < 2 && free > 2 && Math.random() < 0.6) {
      const taken = new Set(this.npcs().map((s) => s.name));
      const name = pick(NPC_NAMES.filter((n) => !taken.has(n)));
      const empty = this.seats.map((s, i) => (s ? -1 : i)).filter((i) => i >= 0);
      this.seats[pick(empty)] = { key: 'npc:' + name, name, npc: true, bet: 0, hands: [], behind: [], bank: 80 + Math.floor(Math.random() * 170), betAt: 0, gone: false };
    }
    for (const s of this.npcs()) s.betAt = now + this.pace(500 + Math.random() * 2200, 150 + Math.random() * 400);
  }

  // ---------------------------------------------------------------- joining

  protected onJoin(p: TP, now: number) {
    const back = this.seats[this.seatIndex(p.key)];
    if (back) back.gone = false; // came back before their hand finished
    if (this.phase === 'bet' && !this.npcs().length) this.manageNpcs(now);
  }

  protected onLeave(p: TP, now: number) {
    this.standUp(p, now);
  }

  private standUp(p: TP, now: number) {
    const i = this.seatIndex(p.key);
    if (i < 0) return;
    const seat = this.seats[i]!;
    if (this.phase === 'bet') {
      if (seat.bet) this.host.settle(p.key, seat.bet, seat.bet);
      for (const b of seat.behind) this.host.settle(b.key, b.amt, b.amt);
      this.seats[i] = null;
      if (!this.anyHumanBet()) this.betEnds = 0;
    } else {
      seat.gone = true;
      if (this.turn?.s === i) this.autoStand(now);
    }
  }

  private anyHumanBet() {
    return this.seats.some((s) => s && ((!s.npc && s.bet > 0) || s.behind.length > 0));
  }

  // ---------------------------------------------------------------- actions

  protected onAction(p: TP, a: string, m: Record<string, unknown>, now: number) {
    const mine = this.seatIndex(p.key);
    if (a === 'sit') {
      if (mine >= 0) return;
      let i = Number(m.seat);
      if (!(i >= 0 && i < BJ_SEATS) || this.seats[i]) i = this.seats.findIndex((s) => !s);
      if (i < 0) return this.toast(p, 'The table is full. You can still bet behind a player.');
      this.seats[i] = { key: p.key, name: p.name, npc: false, bet: 0, hands: [], behind: [], bank: 0, betAt: 0, gone: false };
      this.push(now);
    } else if (a === 'unsit') {
      this.standUp(p, now);
      this.push(now);
    } else if (a === 'bet' || a === 'behind') {
      if (this.phase !== 'bet') return;
      const amt = Number(m.amt);
      if (!BJ_CHIPS.includes(amt)) return;
      if (this.host.barred(p)) return this.toast(p, BARRED_MSG);
      if (a === 'bet') {
        if (mine < 0) return;
        const seat = this.seats[mine]!;
        if (seat.bet + amt > BJ_MAX) return this.toast(p, `The table limit is $${BJ_MAX}.`);
        if (!this.host.take(p, amt)) return this.toast(p, "You can't cover that bet.");
        seat.bet += amt;
      } else {
        const i = Number(m.seat);
        const seat = this.seats[i];
        if (!seat || i === mine) return;
        const b = seat.behind.find((x) => x.key === p.key);
        if ((b?.amt ?? 0) + amt > BJ_MAX) return this.toast(p, `The limit behind one player is $${BJ_MAX}.`);
        if (!this.host.take(p, amt)) return this.toast(p, "You can't cover that bet.");
        if (b) b.amt += amt;
        else seat.behind.push({ key: p.key, amt });
      }
      if (!this.betEnds) this.betEnds = now + 12000;
      // everyone seated has bet: no need to wait out the clock
      if (this.humansSeated().every((s) => s.bet > 0)) this.betEnds = Math.min(this.betEnds, now + this.pace(1800, 700));
      this.push(now);
    } else if (a === 'clear') {
      if (this.phase !== 'bet') return;
      if (mine >= 0 && this.seats[mine]!.bet) {
        this.host.settle(p.key, this.seats[mine]!.bet, this.seats[mine]!.bet);
        this.seats[mine]!.bet = 0;
      }
      for (const s of this.seats) {
        if (!s) continue;
        const b = s.behind.find((x) => x.key === p.key);
        if (b) {
          this.host.settle(p.key, b.amt, b.amt);
          s.behind = s.behind.filter((x) => x !== b);
        }
      }
      if (!this.anyHumanBet()) this.betEnds = 0;
      this.push(now);
    } else if (a === 'hit' || a === 'stand' || a === 'double' || a === 'split') {
      if (this.phase !== 'play' || !this.turn || this.turn.s !== mine) return;
      this.play(a, now, p);
    }
  }

  // ------------------------------------------------------------------ round

  private startBetting(now: number) {
    this.phase = 'bet';
    this.dealer = [];
    this.hole = true;
    this.turn = null;
    this.turnEnds = 0;
    this.betEnds = 0;
    this.won.clear();
    this.seats = this.seats.map((s) => (s && s.gone ? null : s));
    for (const s of this.seats)
      if (s) {
        s.hands = [];
        s.behind = [];
      }
    if (this.shoe.length < 78) this.shoe = newShoe(6); // reshuffle at about three-quarters through
    this.manageNpcs(now);
    this.push(now);
  }

  private deal(now: number) {
    this.phase = 'deal';
    this.betEnds = 0;
    for (const s of this.seats) {
      if (!s) continue;
      if (s.bet > 0) {
        s.hands = [{ cards: [this.card(), this.card()], bet: s.bet, done: false }];
        if (s.npc) s.bank -= s.bet;
        s.bet = 0;
        if (isNatural(s.hands[0])) s.hands[0].done = true;
      } else {
        // nobody to bet behind: hand the money back
        for (const b of s.behind) this.host.settle(b.key, b.amt, b.amt);
        s.behind = [];
      }
    }
    this.dealer = [this.card(), this.card()];
    this.hole = true;
    this.push(now);
    this.after(now, this.pace(1900, 800), (t) => {
      // the dealer peeks for blackjack when showing an ace or a ten
      if (bjCard(this.dealer[0]) >= 10 && bjValue(this.dealer).total === 21) return this.dealerTurn(t);
      this.phase = 'play';
      this.advance(t);
    });
  }

  /** Move to the next hand that still needs playing, or on to the dealer. */
  private advance(now: number) {
    for (let s = 0; s < BJ_SEATS; s++) {
      const seat = this.seats[s];
      if (!seat) continue;
      const h = seat.hands.findIndex((x) => !x.done);
      if (h < 0) continue;
      this.turn = { s, h };
      if (seat.npc) {
        this.turnEnds = 0;
        this.after(now, this.pace(1000 + Math.random() * 500, 300), (t) => this.npcPlay(t));
      } else if (seat.gone) {
        this.turnEnds = 0;
        this.after(now, 200, (t) => this.autoStand(t));
      } else this.turnEnds = now + 20000;
      this.push(now);
      return;
    }
    this.dealerTurn(now);
  }

  private autoStand(now: number) {
    if (this.phase !== 'play' || !this.turn) return;
    this.cancelStep();
    this.play('stand', now);
  }

  private play(a: string, now: number, payer?: TP) {
    const t = this.turn!;
    const seat = this.seats[t.s]!;
    const hand = seat.hands[t.h];
    const two = hand.cards.length === 2;
    if (a === 'double' || a === 'split') {
      const legal = two && (a === 'double' || (!hand.split && seat.hands.length === 1 && bjCard(hand.cards[0]) === bjCard(hand.cards[1])));
      if (!legal) {
        if (payer) return; // a player can simply choose again
        a = 'stand'; // an NPC must never leave the table waiting
      } else if (payer) {
        if (!this.host.take(payer, hand.bet)) return this.toast(payer, "You can't cover that.");
      } else if (seat.bank < hand.bet) a = 'stand';
      else seat.bank -= hand.bet;
    }
    if (a === 'hit') {
      hand.cards.push(this.card());
      if (bjValue(hand.cards).total >= 21) hand.done = true;
    } else if (a === 'stand') hand.done = true;
    else if (a === 'double') {
      hand.bet *= 2;
      hand.cards.push(this.card());
      hand.done = true;
    } else if (a === 'split') {
      const aces = rankOf(hand.cards[0]) === 0;
      seat.hands = hand.cards.map((c) => ({ cards: [c, this.card()], bet: hand.bet, done: aces, split: true }));
      for (const h of seat.hands) if (bjValue(h.cards).total === 21) h.done = true;
    }
    this.advance(now);
  }

  /** NPCs follow basic strategy most of the time, and slip up now and then. */
  private npcPlay(now: number) {
    if (this.phase !== 'play' || !this.turn) return;
    const seat = this.seats[this.turn.s]!;
    const hand = seat.hands[this.turn.h];
    const { total, soft } = bjValue(hand.cards);
    const up = bjCard(this.dealer[0]);
    let a: string;
    if (soft) a = total <= 17 ? 'hit' : total === 18 && up >= 9 ? 'hit' : 'stand';
    else if (total <= 11) a = 'hit';
    else if (total === 12) a = up >= 4 && up <= 6 ? 'stand' : 'hit';
    else if (total <= 16) a = up <= 6 ? 'stand' : 'hit';
    else a = 'stand';
    if (hand.cards.length === 2 && !soft && (total === 10 || total === 11) && up <= 9 && Math.random() < 0.6) a = 'double';
    if (hand.cards.length === 2 && !hand.split && seat.hands.length === 1 && rankOf(hand.cards[0]) === rankOf(hand.cards[1]) && [0, 7].includes(rankOf(hand.cards[0])) && Math.random() < 0.7) a = 'split';
    if (Math.random() < 0.12 && total >= 12 && total <= 16 && !soft) a = a === 'hit' ? 'stand' : 'hit'; // a human-sized mistake
    this.play(a, now);
  }

  private dealerTurn(now: number) {
    this.phase = 'dealer';
    this.turn = null;
    this.turnEnds = 0;
    this.hole = false;
    this.push(now);
    // the dealer only needs to draw if someone is still in with a hand that isn't a blackjack
    const needs = this.seats.some((s) => s && s.hands.some((h) => bjValue(h.cards).total <= 21 && !isNatural(h)));
    const step = (t: number) => {
      if (needs && bjValue(this.dealer).total < 17) {
        this.dealer.push(this.card());
        this.push(t);
        this.after(t, this.pace(950, 400), step);
      } else this.pay(t);
    };
    this.after(now, this.pace(1100, 450), step);
  }

  private pay(now: number) {
    const d = bjValue(this.dealer).total;
    const dealerBJ = this.dealer.length === 2 && d === 21;
    const staked = new Map<string, number>();
    const back = new Map<string, number>();
    const add = (key: string, st: number, ret: number) => {
      staked.set(key, (staked.get(key) ?? 0) + st);
      back.set(key, (back.get(key) ?? 0) + ret);
    };
    for (const s of this.seats) {
      if (!s) continue;
      for (const h of s.hands) {
        const t = bjValue(h.cards).total;
        if (t > 21) [h.res, h.ret] = ['bust', 0];
        else if (dealerBJ) [h.res, h.ret] = isNatural(h) ? ['push', h.bet] : ['lose', 0];
        else if (isNatural(h)) [h.res, h.ret] = ['bj', h.bet + Math.round(h.bet * 1.5)];
        else if (d > 21 || t > d) [h.res, h.ret] = ['win', h.bet * 2];
        else if (t === d) [h.res, h.ret] = ['push', h.bet];
        else [h.res, h.ret] = ['lose', 0];
        if (s.npc) s.bank += h.ret!;
        else add(s.key, h.bet, h.ret!);
      }
      // bets behind ride on the seat's first hand
      const first = s.hands[0];
      if (first) for (const b of s.behind) add(b.key, b.amt, Math.round((b.amt * first.ret!) / first.bet));
    }
    this.won.clear();
    for (const [key, st] of staked) {
      const ret = back.get(key) ?? 0;
      this.host.settle(key, st, ret);
      this.won.set(key, ret - st);
      if (ret - st >= 50) this.host.pop(key, `Blackjack +$${ret - st}`, true);
    }
    this.phase = 'pay';
    this.push(now);
    this.after(now, this.pace(4200, 2000), (t) => this.startBetting(t));
  }

  tick(now: number) {
    this.runStep(now);
    if (this.phase === 'bet') {
      let changed = false;
      for (const s of this.npcs()) {
        if (s.betAt && now >= s.betAt && !s.bet) {
          s.betAt = 0;
          s.bet = Math.min(pick([5, 5, 10, 10, 15, 25]), s.bank);
          changed = true;
        }
      }
      // nobody seated but people watching: the NPCs play on, so there is something to bet behind
      if (!this.betEnds && this.members.size > 0 && !this.humansSeated().length && this.npcs().some((s) => s.bet > 0)) this.betEnds = now + 9000;
      if (changed) this.push(now);
      if (this.betEnds && now >= this.betEnds) {
        if (this.seats.some((s) => s && s.bet > 0) && (this.anyHumanBet() || this.members.size > 0)) this.deal(now);
        else this.betEnds = 0;
      }
    } else if (this.phase === 'play' && this.turnEnds && now >= this.turnEnds) this.autoStand(now);
  }

  view(p: TP, now: number): object {
    const mine = this.seatIndex(p.key);
    const t = this.turn;
    let can: Record<string, boolean> | null = null;
    if (this.phase === 'play' && t && t.s === mine) {
      const seat = this.seats[mine]!;
      const hand = seat.hands[t.h];
      const two = hand.cards.length === 2;
      can = {
        double: two && p.money >= hand.bet,
        split: two && !hand.split && seat.hands.length === 1 && bjCard(hand.cards[0]) === bjCard(hand.cards[1]) && p.money >= hand.bet,
      };
    }
    return {
      phase: this.phase,
      left: this.phase === 'bet' ? (this.betEnds ? Math.max(0, this.betEnds - now) : 0) : this.turnEnds ? Math.max(0, this.turnEnds - now) : 0,
      dealer: this.hole && this.dealer.length ? [this.dealer[0], -1] : this.dealer,
      dealerTotal: this.hole ? null : bjValue(this.dealer).total,
      seats: this.seats.map((s) =>
        s
          ? {
              name: s.name,
              npc: s.npc,
              me: !s.npc && s.key === p.key,
              bet: s.bet,
              hands: s.hands.map((h) => ({ cards: h.cards, bet: h.bet, total: bjValue(h.cards).total, soft: bjValue(h.cards).soft, res: h.res ?? null, ret: h.ret ?? null })),
              behind: s.behind.reduce((n, b) => n + b.amt, 0),
              myBehind: s.behind.find((b) => b.key === p.key)?.amt ?? 0,
            }
          : null,
      ),
      turn: t,
      mySeat: mine,
      can,
      won: this.phase === 'pay' ? (this.won.get(p.key) ?? null) : null,
      quick: this.quick,
      solo: this.solo(),
    };
  }

  get active() {
    return this.members.size > 0 || this.phase !== 'bet' || this.anyHumanBet();
  }
}
