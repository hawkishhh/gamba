// Wire protocol. Every WebSocket frame is one JSON object with a `t` field.

export type Dir = 0 | 1 | 2 | 3; // down, left, right, up

export interface PlayerInfo {
  id: number;
  name: string;
  x: number;
  y: number;
  d: Dir;
  mv: boolean;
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
  | { t: 'me'; money: number; bottles: number; gain?: number; found?: number }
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
