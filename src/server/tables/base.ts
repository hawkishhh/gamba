// What every casino table has in common: who is at it, how money moves in
// and out, and a tiny scheduler for "do this in a second" steps.

import type { GameKind } from '../../shared/games';

/** The parts of a player that tables care about. */
export interface TP {
  id: number;
  key: string; // lowercase username: stable across reconnects
  name: string;
  money: number;
}

/** What a table can ask the casino to do. */
export interface Host {
  send(p: TP, msg: { t: 'table'; game: GameKind; k: string; s: unknown } | { t: 'tev'; e: unknown } | { t: 'toast'; s: string }): void;
  /** Move money from the player's wallet onto the table. False if they can't afford it. */
  take(p: TP, amt: number): boolean;
  /**
   * Resolve money that was on the table: `staked` is what was taken earlier,
   * `returned` is what goes back to the wallet (0 = lost). Works even if the
   * player has disconnected.
   */
  settle(key: string, staked: number, returned: number): void;
  /** Barred from gambling by security (max heat)? */
  barred(p: TP): boolean;
  /** Text over the player's head, for everyone in the casino. */
  pop(key: string, s: string, good: boolean): void;
}

export const NPC_NAMES = ['Marge', 'Dolores', 'Earl', 'Vince', 'Rosa', 'Hank', 'Pearl', 'Otis', 'Gloria', 'Stan', 'Bea', 'Lou', 'Mavis', 'Chip', 'Irene', 'Walt', 'Dot', 'Ray', 'Flo', 'Gene', 'Ada', 'Buck', 'Nell', 'Sal', 'Opal', 'Ike', 'June', 'Moe', 'Tess', 'Abe'];
export const pick = <V>(a: readonly V[]): V => a[Math.floor(Math.random() * a.length)];
export const BARRED_MSG = 'Security has barred you from gambling until tomorrow.';

export abstract class Table {
  /** Everyone with this table's screen open: players and spectators. */
  members = new Set<TP>();
  /** Faster NPC turns and pauses. Only a player alone at the table can switch it on. */
  quick = false;
  private step: { at: number; fn: (now: number) => void } | null = null;

  constructor(protected host: Host, readonly key: string, readonly game: GameKind) {}

  join(p: TP, now: number) {
    this.members.add(p);
    if (this.members.size > 1) this.quick = false;
    this.onJoin(p, now);
    this.push(now);
  }

  leave(p: TP, now: number) {
    if (!this.members.has(p)) return;
    this.onLeave(p, now);
    this.members.delete(p);
    this.push(now);
  }

  act(p: TP, a: string, m: Record<string, unknown>, now: number) {
    if (!this.members.has(p)) return;
    if (a === 'quick') {
      if (this.members.size === 1) {
        this.quick = !this.quick;
        this.push(now);
      }
      return;
    }
    this.onAction(p, a, m, now);
  }

  /** Send everyone at the table their view of it. */
  push(now: number) {
    for (const m of this.members) this.host.send(m, { t: 'table', game: this.game, k: this.key, s: this.view(m, now) });
  }

  protected toast(p: TP, s: string) {
    this.host.send(p, { t: 'toast', s });
  }
  protected ev(e: unknown, to?: TP) {
    if (to) this.host.send(to, { t: 'tev', e });
    else for (const m of this.members) this.host.send(m, { t: 'tev', e });
  }
  protected solo() {
    return this.members.size === 1;
  }
  /** Normal pace, or the quick one if the lone player asked for it. */
  protected pace(normal: number, quick: number) {
    return this.quick ? quick : normal;
  }
  protected memberByKey(key: string): TP | undefined {
    for (const m of this.members) if (m.key === key) return m;
    return undefined;
  }

  /** Schedule the table's next step (only one can be pending). */
  protected after(now: number, ms: number, fn: (now: number) => void) {
    this.step = { at: now + ms, fn };
  }
  protected cancelStep() {
    this.step = null;
  }
  protected get stepPending() {
    return this.step !== null;
  }
  protected runStep(now: number) {
    const s = this.step;
    if (s && now >= s.at) {
      this.step = null;
      s.fn(now);
    }
  }

  protected onJoin(_p: TP, _now: number) {}
  protected onLeave(_p: TP, _now: number) {}
  protected abstract onAction(p: TP, a: string, m: Record<string, unknown>, now: number): void;
  abstract tick(now: number): void;
  abstract view(p: TP, now: number): object;
  /** Does this table need ticking right now? */
  abstract get active(): boolean;
}
