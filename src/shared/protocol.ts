// Wire protocol. Every WebSocket frame is one JSON object with a `t` field.

import type { SkillKey, Skills } from './economy';
import type { GameKind } from './games';

export type Dir = 0 | 1 | 2 | 3; // down, left, right, up

export interface PlayerInfo {
  id: number;
  name: string;
  x: number;
  y: number;
  d: Dir;
  mv: boolean;
  /** the game they're at a table for, if any */
  g?: GameKind | null;
}

export interface NpcInfo {
  i: number;
  seed: number;
  /** current position */
  x: number;
  y: number;
  /** walking toward (equal to x,y when standing) */
  tx: number;
  ty: number;
}

// ---------- client -> server ----------
export type ClientMsg =
  | { t: 'auth'; token: string }
  | { t: 'm'; x: number; y: number; d: Dir; mv: boolean }
  | { t: 'chat'; s: string }
  | { t: 'act'; k: 'trash'; id: number }
  | { t: 'act'; k: 'sell' }
  | { t: 'buy'; k: SkillKey }
  /** try to pickpocket wandering NPC number i */
  | { t: 'pick'; i: number }
  /** stop the pickpocket wheel; ms = how long it had been spinning on your screen */
  | { t: 'stop'; ms: number }
  /** spin slot machine number `at` (index among the map's slot machines) */
  | { t: 'slot'; at: number; bet: number }
  | { t: 'gift'; to: number; amount: number }
  /** walk up to station number k and open its table */
  | { t: 'tjoin'; k: number }
  | { t: 'tleave' }
  /** an action at the table you're at (bet, hit, fold...) */
  | { t: 'g'; a: string; [param: string]: unknown }
  /** waiter job: take an order at the bar / hand in the mixed drink / serve it / give up */
  | { t: 'job'; a: 'order' }
  | { t: 'job'; a: 'mix'; ing: number[]; ms: number }
  | { t: 'job'; a: 'serve' }
  | { t: 'job'; a: 'quit' }
  | { t: 'ping'; n: number };

// ---------- server -> client ----------
export type ServerMsg =
  | {
      t: 'welcome';
      id: number;
      name: string;
      x: number;
      y: number;
      money: number;
      bottles: number;
      skills: Skills;
      heat: number;
      players: PlayerInfo[];
      npcs: NpcInfo[];
      /** which trash cans currently hold bottles */
      trash: boolean[];
      day: number;
      dayElapsed: number;
      /** length of one in-game day, in real milliseconds */
      dayLen: number;
    }
  | { t: 'join'; p: PlayerInfo }
  | { t: 'leave'; id: number }
  /** position snapshot: [id, x, y, dir, moving] */
  | { t: 's'; p: [number, number, number, Dir, 0 | 1][] }
  | { t: 'npc'; i: number; x: number; y: number; tx: number; ty: number }
  | { t: 'chat'; id: number; name: string; s: string }
  | { t: 'me'; money: number; bottles: number; skills: Skills; heat: number; gain?: number; found?: number }
  /** the pickpocket wheel: hit zone centred on `target` (0..1) and `win` wide */
  | { t: 'check'; win: number; target: number; period: number; turns: number; tier: number }
  | { t: 'pickres'; result: 'hit' | 'caught' | 'nerve'; amount: number; fine: number }
  | { t: 'slotres'; reels: number[]; mult: number; win: number; bet: number }
  /** text that floats up over a player's head, shown to everyone */
  | { t: 'pop'; id: number; s: string; good: boolean }
  /** an NPC says something */
  | { t: 'nsay'; i: number; s: string }
  /** the table you're at, as you see it (your own cards, your own bets) */
  | { t: 'table'; game: GameKind; k: string; s: unknown }
  /** a one-off table event (a plinko ball dropping) */
  | { t: 'tev'; e: unknown }
  /** a player sat down at, or left, a game */
  | { t: 'at'; id: number; g: GameKind | null }
  /** a guest's order: which drink, and which table (station id) it goes to */
  | { t: 'order'; drink: number; dest: number }
  /** the drink is made: how good it is (0..1), ms allowed for the fast bonus, ms until it goes warm */
  | { t: 'carry'; drink: number; dest: number; q: number; par: number; expire: number }
  /** the job ended: tip paid (0 if it went warm or was abandoned) */
  | { t: 'jobdone'; tip: number; fast: boolean; why: 'served' | 'warm' | 'quit' }
  | { t: 'busy'; ms: number; k: 'trash'; id: number }
  | { t: 'trash'; id: number; has: boolean }
  | { t: 'day'; day: number; dayElapsed: number }
  | { t: 'toast'; s: string }
  | { t: 'fix'; x: number; y: number }
  | { t: 'pong'; n: number }
  | { t: 'kick'; why: string };

export interface AuthResponse {
  ok: boolean;
  token?: string;
  name?: string;
  error?: string;
}
