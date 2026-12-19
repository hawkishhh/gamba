// The casino: one Durable Object holding every account and the live world.
// It is authoritative for money, inventory, the day clock and NPCs. Player
// movement is reported by clients and sanity-checked here.

import { DurableObject } from 'cloudflare:workers';
import type { Env } from './index';
import {
  BOTTLE_PRICE,
  CHAT_MAX_LEN,
  DAY_LENGTH_MS,
  INTERACT_RANGE,
  MAX_ACCOUNTS,
  MAX_PLAYERS,
  NPC_COUNT,
  NPC_SPEED,
  PIN_RE,
  TICK_MS,
  TILE,
  TRASH_REFILL_MAX_MS,
  TRASH_REFILL_MIN_MS,
  USERNAME_RE,
} from '../shared/config';
import { MAP_H, MAP_W, NPC_TILES, SPAWN, T, blocked, lineClear, objCenter, rng, slotMachines, staticNpcs, tileAt, trashCans } from '../shared/map';
import { DRINKS, INGREDIENTS, ORDER_EXPIRE_MS, barDistance, deliverySpots, drinkQuality, parMs, pourLevel, tipFor } from '../shared/waiter';
import {
  HEAT_MAX,
  MARK_TIERS,
  PICK_TURNS,
  PICK_WARY_MS,
  SKILLS,
  SLOT_BETS,
  bottleCap,
  buyBlocker,
  lvl,
  pickFine,
  markTier,
  pickWindow,
  playerSpeed,
  rummageMs,
  slotMultiplier,
  spinReel,
  wheelDistance,
  type SkillKey,
  type Skills,
} from '../shared/economy';
import type { AuthResponse, ClientMsg, Dir, NpcInfo, PlayerInfo, ServerMsg } from '../shared/protocol';
import { stationDistance, stations } from '../shared/map';
import type { Host, TP, Table } from './tables/base';
import { makeRoundTable } from './tables/round';
import { Craps, Plinko } from './tables/small';
import { Blackjack } from './tables/blackjack';
import { Poker } from './tables/poker';

interface Player {
  id: number;
  ws: WebSocket;
  key: string; // lowercase username
  name: string;
  x: number;
  y: number;
  d: Dir;
  mv: boolean;
  money: number;
  bottles: number;
  skills: Skills;
  heat: number;
  /** a pickpocket wheel currently spinning for this player */
  check: { npc: number; startedAt: number; win: number; target: number; tier: number } | null;
  lastPickAt: number;
  lastSlotAt: number;
  lastMoveAt: number;
  posDirty: boolean;
  saveDirty: boolean;
  /** money changed: written to the database within a couple of seconds */
  moneyDirty: boolean;
  /** money currently sitting on a table (bets in play, a poker stack) */
  held: number;
  table: Table | null;
  busy: { until: number; trashId: number } | null;
  /** the waiter job in progress, if any */
  job: { drink: number; dest: number; stage: 'mix' | 'carry'; at: number; q: number } | null;
  lastChatAt: number;
  msgWindowStart: number;
  msgCount: number;
}

interface Conn {
  ws: WebSocket;
  player: Player | null;
  authTimer: ReturnType<typeof setTimeout> | null;
}

interface Npc {
  i: number;
  seed: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  startAt: number;
  arriveAt: number;
  nextAt: number;
  waryUntil: number;
}

interface AccountRow {
  username: string;
  name: string;
  salt: string;
  pin_hash: string;
  money: number;
  bottles: number;
  x: number | null;
  y: number | null;
  fails: number;
  lock_until: number;
  skills: string | null;
  heat: number | null;
  heat_day: number | null;
  held: number | null;
  [k: string]: SqlStorageValue;
}

const MAX_FAILS = 5;
const LOCK_MS = 5 * 60 * 1000;
const SAVE_EVERY_MS = 30 * 1000;
const SESSION_TTL_MS = 60 * 24 * 60 * 60 * 1000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function hex(buf: ArrayBuffer | Uint8Array): string {
  const a = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of a) s += b.toString(16).padStart(2, '0');
  return s;
}

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return hex(a);
}

// A 4-digit PIN has only 10,000 possibilities, so no hash makes it strong.
// What actually protects accounts is the wrong-guess lockout below. The salted
// hash just keeps PINs from sitting in the database as plain text.
async function hashPin(salt: string, pin: string): Promise<string> {
  const data = new TextEncoder().encode(`gamba:${salt}:${pin}`);
  return hex(await crypto.subtle.digest('SHA-256', data));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export class Casino extends DurableObject<Env> {
  private sql: SqlStorage;
  private conns = new Map<WebSocket, Conn>();
  private players = new Map<number, Player>();
  private nextId = 1;

  private day = 1;
  private dayElapsed = 0;
  private dayLen = DAY_LENGTH_MS;

  private npcs: Npc[] = [];
  private trash: { has: boolean; refillAt: number }[] = trashCans.map(() => ({ has: true, refillAt: 0 }));

  private timer: ReturnType<typeof setInterval> | null = null;
  private lastTick = 0;
  private lastSave = 0;
  private lastMoneySave = 0;

  private ipHits = new Map<string, { n: number; t: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    const customDay = Number(env.DAY_LENGTH_MS);
    if (Number.isFinite(customDay) && customDay >= 5000) this.dayLen = customDay;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        username   TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        salt       TEXT NOT NULL,
        pin_hash   TEXT NOT NULL,
        created    INTEGER NOT NULL,
        money      INTEGER NOT NULL DEFAULT 0,
        bottles    INTEGER NOT NULL DEFAULT 0,
        x          REAL,
        y          REAL,
        fails      INTEGER NOT NULL DEFAULT 0,
        lock_until INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token    TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        created  INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS world (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    `);
    // Columns added after the first release. Existing databases get them here.
    for (const col of ["skills TEXT NOT NULL DEFAULT '{}'", 'heat INTEGER NOT NULL DEFAULT 0', 'heat_day INTEGER NOT NULL DEFAULT 0', 'held INTEGER NOT NULL DEFAULT 0']) {
      try {
        this.sql.exec(`ALTER TABLE accounts ADD COLUMN ${col}`);
      } catch {
        /* already there */
      }
    }
    // The server restarted (an update, usually), so every table is gone. Any money
    // that was on a table at that moment goes back to its owner.
    this.sql.exec('UPDATE accounts SET money = money + held, held = 0 WHERE held > 0');
    for (const row of this.sql.exec<{ k: string; v: string }>('SELECT k, v FROM world')) {
      if (row.k === 'day') this.day = Number(row.v) || 1;
      if (row.k === 'dayElapsed') this.dayElapsed = Number(row.v) || 0;
    }
    this.spawnNpcs();
  }

  // ------------------------------------------------------------------ HTTP

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/ws') return this.handleSocket(request);
      if (url.pathname === '/api/status') {
        return json({ ok: true, players: this.players.size, max: MAX_PLAYERS, day: this.day });
      }
      if (request.method !== 'POST') return json({ ok: false, error: 'Not found' }, 404);

      const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
      if (!this.allowIp(ip)) return json({ ok: false, error: 'Too many attempts. Wait a minute and try again.' }, 429);

      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return json({ ok: false, error: 'Bad request' }, 400);
      }
      if (url.pathname === '/api/register') return json(await this.register(body));
      if (url.pathname === '/api/login') return json(await this.login(body));
      if (url.pathname === '/api/admin/reset-pin') return json(await this.adminResetPin(body));
      return json({ ok: false, error: 'Not found' }, 404);
    } catch (err) {
      console.error('fetch error', err);
      return json({ ok: false, error: 'Server error' }, 500);
    }
  }

  private allowIp(ip: string): boolean {
    const now = Date.now();
    const h = this.ipHits.get(ip);
    if (!h || now - h.t > 60_000) {
      this.ipHits.set(ip, { n: 1, t: now });
      if (this.ipHits.size > 500) this.ipHits.clear();
      return true;
    }
    h.n++;
    return h.n <= 20;
  }

  private account(key: string): AccountRow | null {
    const rows = this.sql.exec<AccountRow>('SELECT * FROM accounts WHERE username = ?', key).toArray();
    return rows[0] ?? null;
  }

  private newSession(key: string): string {
    const token = randomHex(24);
    const now = Date.now();
    this.sql.exec('DELETE FROM sessions WHERE created < ?', now - SESSION_TTL_MS);
    this.sql.exec('INSERT INTO sessions (token, username, created) VALUES (?, ?, ?)', token, key, now);
    return token;
  }

  private async register(body: Record<string, unknown>): Promise<AuthResponse> {
    const name = String(body.username ?? '').trim();
    const pin = String(body.pin ?? '');
    if (!USERNAME_RE.test(name)) return { ok: false, error: 'Username must be 3-12 letters, numbers or underscores.' };
    if (!PIN_RE.test(pin)) return { ok: false, error: 'PIN must be exactly 4 digits.' };
    const key = name.toLowerCase();
    if (this.account(key)) return { ok: false, error: 'That username is taken.' };
    const count = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM accounts').one().n;
    if (count >= MAX_ACCOUNTS) return { ok: false, error: 'This casino is not taking new members right now.' };
    const salt = randomHex(8);
    const pinHash = await hashPin(salt, pin);
    const startMoney = Math.max(0, Math.floor(Number(this.env.START_MONEY) || 0));
    this.sql.exec(
      'INSERT INTO accounts (username, name, salt, pin_hash, created, money) VALUES (?, ?, ?, ?, ?, ?)',
      key, name, salt, pinHash, Date.now(), startMoney,
    );
    return { ok: true, token: this.newSession(key), name };
  }

  private async login(body: Record<string, unknown>): Promise<AuthResponse> {
    const key = String(body.username ?? '').trim().toLowerCase();
    const pin = String(body.pin ?? '');
    const acct = this.account(key);
    if (!acct || !PIN_RE.test(pin)) return { ok: false, error: 'Wrong username or PIN.' };
    const now = Date.now();
    if (acct.lock_until > now) {
      const mins = Math.ceil((acct.lock_until - now) / 60_000);
      return { ok: false, error: `Too many wrong PINs. Try again in ${mins} minute${mins === 1 ? '' : 's'}.` };
    }
    const pinHash = await hashPin(acct.salt, pin);
    if (!safeEqual(pinHash, acct.pin_hash)) {
      const fails = acct.fails + 1;
      if (fails >= MAX_FAILS) {
        this.sql.exec('UPDATE accounts SET fails = 0, lock_until = ? WHERE username = ?', now + LOCK_MS, key);
        return { ok: false, error: 'Too many wrong PINs. This account is locked for 5 minutes.' };
      }
      this.sql.exec('UPDATE accounts SET fails = ? WHERE username = ?', fails, key);
      return { ok: false, error: `Wrong username or PIN. (${MAX_FAILS - fails} tries left)` };
    }
    this.sql.exec('UPDATE accounts SET fails = 0, lock_until = 0 WHERE username = ?', key);
    return { ok: true, token: this.newSession(key), name: acct.name };
  }

  private async adminResetPin(body: Record<string, unknown>): Promise<AuthResponse> {
    const adminKey = this.env.ADMIN_KEY;
    if (!adminKey) return { ok: false, error: 'No ADMIN_KEY secret is set on the server.' };
    if (!safeEqual(String(body.key ?? ''), adminKey)) return { ok: false, error: 'Wrong admin key.' };
    const key = String(body.username ?? '').trim().toLowerCase();
    const pin = String(body.pin ?? '');
    if (!PIN_RE.test(pin)) return { ok: false, error: 'PIN must be exactly 4 digits.' };
    const acct = this.account(key);
    if (!acct) return { ok: false, error: 'No such account.' };
    const salt = randomHex(8);
    this.sql.exec(
      'UPDATE accounts SET salt = ?, pin_hash = ?, fails = 0, lock_until = 0 WHERE username = ?',
      salt, await hashPin(salt, pin), key,
    );
    this.sql.exec('DELETE FROM sessions WHERE username = ?', key);
    return { ok: true, name: acct.name };
  }

  // ------------------------------------------------------------- WebSocket

  private handleSocket(request: Request): Response {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket', { status: 426 });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();

    const conn: Conn = { ws: server, player: null, authTimer: null };
    this.conns.set(server, conn);
    // A connection that never signs in is dropped.
    conn.authTimer = setTimeout(() => {
      if (!conn.player) this.drop(conn, 'Sign-in timed out.');
    }, 10_000);

    server.addEventListener('message', (ev) => {
      try {
        this.onMessage(conn, ev.data);
      } catch (err) {
        console.error('message error', err);
      }
    });
    const gone = () => this.onClose(conn);
    server.addEventListener('close', gone);
    server.addEventListener('error', gone);

    return new Response(null, { status: 101, webSocket: client });
  }

  private send(ws: WebSocket, msg: ServerMsg) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* socket already closed */
    }
  }

  private broadcast(msg: ServerMsg, except?: Player) {
    const data = JSON.stringify(msg);
    for (const p of this.players.values()) {
      if (p === except) continue;
      try {
        p.ws.send(data);
      } catch {
        /* closed */
      }
    }
  }

  private drop(conn: Conn, why: string) {
    this.send(conn.ws, { t: 'kick', why });
    try {
      conn.ws.close(4000, why.slice(0, 100));
    } catch {
      /* already closed */
    }
    this.onClose(conn);
  }

  private onClose(conn: Conn) {
    if (!this.conns.has(conn.ws)) return;
    this.conns.delete(conn.ws);
    if (conn.authTimer) clearTimeout(conn.authTimer);
    const p = conn.player;
    if (p && this.players.get(p.id) === p) {
      if (p.table) this.leaveTable(p);
      this.players.delete(p.id);
      this.savePlayer(p);
      this.broadcast({ t: 'leave', id: p.id });
      if (this.players.size === 0) this.stopTicking();
    }
  }

  private onMessage(conn: Conn, data: string | ArrayBuffer) {
    if (typeof data !== 'string' || data.length > 1024) return;
    let msg: ClientMsg;
    try {
      msg = JSON.parse(data) as ClientMsg;
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (!conn.player) {
      if (msg.t === 'auth') this.onAuth(conn, String(msg.token ?? ''));
      return;
    }
    const p = conn.player;
    const now = Date.now();

    // Flood guard: nobody legitimately sends more than ~15 messages a second.
    if (now - p.msgWindowStart > 1000) {
      p.msgWindowStart = now;
      p.msgCount = 0;
    }
    if (++p.msgCount > 40) return;

    switch (msg.t) {
      case 'm':
        this.onMove(p, msg, now);
        break;
      case 'chat':
        this.onChat(p, msg.s, now);
        break;
      case 'act':
        if (msg.k === 'trash') this.onRummage(p, msg.id, now);
        else if (msg.k === 'sell') this.onSell(p);
        break;
      case 'job':
        this.onJob(p, msg, now);
        break;
      case 'buy':
        this.onBuy(p, msg.k);
        break;
      case 'pick':
        this.onPick(p, msg.i, now);
        break;
      case 'stop':
        this.onStop(p, msg.ms, now);
        break;
      case 'slot':
        this.onSlot(p, msg.at, msg.bet, now);
        break;
      case 'gift':
        this.onGift(p, msg.to, msg.amount);
        break;
      case 'tjoin':
        this.onTableJoin(p, msg.k, now);
        break;
      case 'tleave':
        this.leaveTable(p);
        break;
      case 'g':
        p.table?.act(p, String(msg.a), msg as Record<string, unknown>, now);
        break;
      case 'ping':
        this.send(p.ws, { t: 'pong', n: Number(msg.n) || 0 });
        break;
    }
  }

  private onAuth(conn: Conn, token: string) {
    const rows = this.sql
      .exec<{ username: string; created: number }>('SELECT username, created FROM sessions WHERE token = ?', token)
      .toArray();
    const session = rows[0];
    const acct = session && Date.now() - session.created < SESSION_TTL_MS ? this.account(session.username) : null;
    if (!acct) {
      this.drop(conn, 'Please sign in again.');
      return;
    }
    // One live connection per account: the newest sign-in wins.
    for (const other of this.conns.values()) {
      if (other.player && other.player.key === acct.username) this.drop(other, 'You signed in somewhere else.');
    }
    if (this.players.size >= MAX_PLAYERS) {
      this.drop(conn, `The casino is full (${MAX_PLAYERS}/${MAX_PLAYERS}). Try again in a bit.`);
      return;
    }

    // First visit: appear just inside the front doors, a little spread out so
    // friends who join together don't stand on top of each other.
    let x = acct.x ?? SPAWN.x + Math.round((Math.random() - 0.5) * 64);
    let y = acct.y ?? SPAWN.y + Math.round((Math.random() - 0.5) * 20);
    if (!Number.isFinite(x) || !Number.isFinite(y) || blocked(x, y)) {
      x = SPAWN.x;
      y = SPAWN.y;
    }
    const now = Date.now();
    const p: Player = {
      id: this.nextId++,
      ws: conn.ws,
      key: acct.username,
      name: acct.name,
      x, y,
      d: 0,
      mv: false,
      money: acct.money,
      bottles: acct.bottles,
      skills: this.parseSkills(acct.skills),
      // heat belongs to the day it was earned on
      heat: acct.heat_day === this.day ? (acct.heat ?? 0) : 0,
      check: null,
      lastPickAt: 0,
      lastSlotAt: 0,
      lastMoveAt: now,
      posDirty: false,
      saveDirty: false,
      moneyDirty: false,
      held: acct.held ?? 0,
      table: null,
      busy: null,
      job: null,
      lastChatAt: 0,
      msgWindowStart: now,
      msgCount: 0,
    };
    conn.player = p;
    if (conn.authTimer) clearTimeout(conn.authTimer);
    conn.authTimer = null;

    const wasEmpty = this.players.size === 0;
    this.players.set(p.id, p);
    if (wasEmpty) this.startTicking();

    this.send(p.ws, {
      t: 'welcome',
      id: p.id,
      name: p.name,
      x: p.x,
      y: p.y,
      money: p.money,
      bottles: p.bottles,
      skills: p.skills,
      heat: p.heat,
      players: [...this.players.values()].filter((o) => o !== p).map((o) => this.info(o)),
      npcs: this.npcs.map((n) => this.npcInfo(n, now)),
      trash: this.trash.map((c) => c.has),
      day: this.day,
      dayElapsed: this.dayElapsed,
      dayLen: this.dayLen,
    });
    this.broadcast({ t: 'join', p: this.info(p) }, p);
  }

  private info(p: Player): PlayerInfo {
    return { id: p.id, name: p.name, x: Math.round(p.x), y: Math.round(p.y), d: p.d, mv: p.mv, g: p.table?.game ?? null };
  }

  // -------------------------------------------------------------- actions

  private onMove(p: Player, msg: { x: number; y: number; d: Dir; mv: boolean }, now: number) {
    const x = Number(msg.x);
    const y = Number(msg.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const dt = Math.min(now - p.lastMoveAt, 1000);
    // Generous allowance: honest clients on a shaky connection must never
    // rubber-band, but teleporting across the map is refused.
    const maxDist = playerSpeed(p.skills) * (dt / 1000) * 1.75 + 14;
    const dist = Math.hypot(x - p.x, y - p.y);
    if (dist > maxDist || blocked(x, y) || p.busy || p.table) {
      if (dist > 0.5) this.send(p.ws, { t: 'fix', x: p.x, y: p.y });
      p.lastMoveAt = now;
      return;
    }
    p.x = x;
    p.y = y;
    p.d = (msg.d === 1 || msg.d === 2 || msg.d === 3 ? msg.d : 0) as Dir;
    p.mv = !!msg.mv;
    p.lastMoveAt = now;
    p.posDirty = true;
    p.saveDirty = true;
  }

  private onChat(p: Player, raw: unknown, now: number) {
    if (now - p.lastChatAt < 400) return;
    const s = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, CHAT_MAX_LEN);
    if (!s) return;
    p.lastChatAt = now;
    this.broadcast({ t: 'chat', id: p.id, name: p.name, s });
  }

  private near(p: Player, x: number, y: number, extra = 0): boolean {
    return Math.hypot(p.x - x, p.y - 4 - y) <= INTERACT_RANGE + extra;
  }

  private onRummage(p: Player, id: unknown, now: number) {
    const i = Number(id);
    const can = this.trash[i];
    if (!can || p.busy) return;
    const c = objCenter(trashCans[i]);
    if (!this.near(p, c.x, c.y)) return;
    if (p.bottles >= bottleCap(p.skills)) {
      this.send(p.ws, { t: 'toast', s: "You can't carry any more bottles. Gus outside buys them." });
      return;
    }
    if (!can.has) {
      this.send(p.ws, { t: 'toast', s: 'Nothing but coffee cups.' });
      return;
    }
    // Claim the can right away so two players can't loot it at once.
    can.has = false;
    can.refillAt = now + TRASH_REFILL_MIN_MS + Math.random() * (TRASH_REFILL_MAX_MS - TRASH_REFILL_MIN_MS);
    this.broadcast({ t: 'trash', id: i, has: false });
    const ms = rummageMs(p.skills);
    p.busy = { until: now + ms, trashId: i };
    p.mv = false;
    p.posDirty = true;
    this.send(p.ws, { t: 'busy', ms, k: 'trash', id: i });
  }

  private finishRummage(p: Player) {
    p.busy = null;
    const found = Math.min(1 + Math.floor(Math.random() * 3), bottleCap(p.skills) - p.bottles);
    p.bottles += found;
    this.savePlayer(p); // inventory changes are written straight away
    this.sendMe(p, { found });
  }

  // ------------------------------------------------------------ waiter job

  private endJob(p: Player, tip: number, fast: boolean, why: 'served' | 'warm' | 'quit') {
    p.job = null;
    this.send(p.ws, { t: 'jobdone', tip, fast, why });
  }

  private onJob(p: Player, msg: { a: string; ing?: unknown; ms?: unknown }, now: number) {
    const job = p.job;
    if (msg.a === 'order') {
      if (p.busy || p.check || p.table) return;
      if (barDistance(p.x, p.y - 4) > 30) return;
      if (job && job.stage === 'carry') {
        this.send(p.ws, { t: 'toast', s: `Deliver the ${DRINKS[job.drink].name} first.` });
        return;
      }
      const drink = Math.floor(Math.random() * DRINKS.length);
      const dest = deliverySpots[Math.floor(Math.random() * deliverySpots.length)];
      p.job = { drink, dest, stage: 'mix', at: now, q: 0 };
      this.send(p.ws, { t: 'order', drink, dest });
    } else if (msg.a === 'mix') {
      if (!job || job.stage !== 'mix') return;
      const ing = Array.isArray(msg.ing) ? msg.ing.map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < INGREDIENTS.length).slice(0, 3) : [];
      const ms = Number(msg.ms);
      // the pour can't have lasted longer than the order has existed
      const level = Number.isFinite(ms) && ms >= 0 && ms <= now - job.at + 200 ? pourLevel(ms) : 0;
      job.q = drinkQuality(job.drink, ing, level);
      job.stage = 'carry';
      job.at = now;
      this.send(p.ws, { t: 'carry', drink: job.drink, dest: job.dest, q: job.q, par: Math.round(parMs(job.dest)), expire: ORDER_EXPIRE_MS });
    } else if (msg.a === 'serve') {
      if (!job || job.stage !== 'carry') return;
      if (stationDistance(stations[job.dest], p.x, p.y - 4) > 30) return;
      const took = now - job.at;
      if (took > ORDER_EXPIRE_MS) return this.endJob(p, 0, false, 'warm');
      const fast = took <= parMs(job.dest);
      const tip = tipFor(job.q, fast);
      p.money += tip;
      this.savePlayer(p);
      this.endJob(p, tip, fast, 'served');
      this.sendMe(p, { gain: tip });
      this.pop(p, `+$${tip} tip`, true);
    } else if (msg.a === 'quit') {
      if (job) this.endJob(p, 0, false, 'quit');
    }
  }

  private onSell(p: Player) {
    const gus = staticNpcs[0];
    if (!this.near(p, gus.x, gus.y - 4, 10)) return;
    if (p.bottles <= 0) {
      this.send(p.ws, { t: 'toast', s: 'You have no bottles to sell.' });
      return;
    }
    const gain = p.bottles * BOTTLE_PRICE;
    p.money += gain;
    p.bottles = 0;
    this.savePlayer(p);
    this.sendMe(p, { gain });
  }


  // ----------------------------------------------------------- game tables

  private tables = new Map<string, Table>();

  /** What tables are allowed to ask of the casino: move money, tell people things. */
  private host: Host = {
    send: (p, msg) => this.send((p as Player).ws, msg as ServerMsg),
    take: (tp, amt) => {
      const p = tp as Player;
      if (!(amt > 0) || !Number.isInteger(amt) || p.money < amt) return false;
      p.money -= amt;
      p.held += amt;
      p.moneyDirty = true;
      this.sendMe(p);
      return true;
    },
    settle: (key, staked, returned) => {
      const p = [...this.players.values()].find((x) => x.key === key);
      if (p) {
        p.held = Math.max(0, p.held - staked);
        p.money += returned;
        p.moneyDirty = true;
        this.sendMe(p);
      } else {
        // they disconnected mid-round: pay their account directly
        this.sql.exec('UPDATE accounts SET money = money + ?, held = MAX(0, held - ?) WHERE username = ?', returned, staked, key);
      }
    },
    barred: (p) => (p as Player).heat >= HEAT_MAX,
    pop: (key, s, good) => {
      const p = [...this.players.values()].find((x) => x.key === key);
      if (p) this.pop(p, s, good);
    },
  };

  private onTableJoin(p: Player, rawK: unknown, now: number) {
    const st = stations[Number(rawK)];
    if (!st || p.busy || p.check) return;
    if (stationDistance(st, p.x, p.y - 4) > 26) return;
    if (p.table) {
      if (p.table.key === st.table) return p.table.push(now);
      this.leaveTable(p);
    }
    let table = this.tables.get(st.table);
    if (!table) {
      table =
        makeRoundTable(this.host, st.table, st.game) ??
        (st.game === 'craps' ? new Craps(this.host, st.table) : st.game === 'plinko' ? new Plinko(this.host, st.table) : st.game === 'blackjack' ? new Blackjack(this.host, st.table) : new Poker(this.host, st.table));
      this.tables.set(st.table, table);
    }
    p.table = table;
    p.mv = false;
    p.posDirty = true;
    table.join(p as TP, now);
    this.broadcast({ t: 'at', id: p.id, g: table.game });
  }

  private leaveTable(p: Player) {
    const table = p.table;
    if (!table) return;
    p.table = null;
    table.leave(p as TP, Date.now());
    this.broadcast({ t: 'at', id: p.id, g: null });
  }

  // ------------------------------------------------- skills, theft, slots

  private parseSkills(raw: string | null): Skills {
    const out: Skills = {};
    try {
      const obj = JSON.parse(raw || '{}') as Record<string, unknown>;
      for (const def of SKILLS) {
        const v = Math.floor(Number(obj[def.key]));
        if (v > 0) out[def.key] = Math.min(v, def.costs.length);
      }
    } catch {
      /* corrupt value: start with no skills rather than crash */
    }
    return out;
  }

  private sendMe(p: Player, extra: { gain?: number; found?: number } = {}) {
    this.send(p.ws, { t: 'me', money: p.money, bottles: p.bottles, skills: p.skills, heat: p.heat, ...extra });
  }

  /** Text that floats over a player's head for everyone to see. */
  private pop(p: Player, s: string, good: boolean) {
    this.broadcast({ t: 'pop', id: p.id, s, good });
  }

  private onBuy(p: Player, key: unknown) {
    const def = SKILLS.find((d) => d.key === key);
    if (!def) return;
    const why = buyBlocker(p.skills, p.money, def.key as SkillKey);
    if (why) {
      this.send(p.ws, { t: 'toast', s: why });
      return;
    }
    const level = lvl(p.skills, def.key);
    p.money -= def.costs[level];
    p.skills[def.key] = level + 1;
    this.savePlayer(p);
    this.sendMe(p);
    this.pop(p, `${def.name} ${level + 1}`, true);
  }

  private onPick(p: Player, rawI: unknown, now: number) {
    const n = this.npcs[Number(rawI)];
    if (!n || p.check || p.busy || now - p.lastPickAt < 1500) return;
    const pos = this.npcPos(n, now);
    // The NPC is moving and the two screens are never perfectly in step, so be generous.
    if (Math.hypot(p.x - pos.x, p.y - pos.y) > INTERACT_RANGE + 22) return;
    p.lastPickAt = now;
    if (now < n.waryUntil) {
      this.send(p.ws, { t: 'toast', s: "They're keeping a hand on their wallet. Try someone else." });
      return;
    }
    n.waryUntil = now + PICK_WARY_MS;
    // The mark stops walking while you work.
    n.x = n.tx = Math.round(pos.x);
    n.y = n.ty = Math.round(pos.y);
    n.startAt = n.arriveAt = now;
    const tierIndex = markTier(n.i, this.day);
    const tier = MARK_TIERS[tierIndex];
    n.nextAt = now + tier.periodMs * PICK_TURNS + 2500;
    this.broadcast({ t: 'npc', i: n.i, x: n.x, y: n.y, tx: n.tx, ty: n.ty });

    // Richer marks are harder: a smaller sweet spot and a faster needle.
    const win = pickWindow(p.skills) * tier.windowScale;
    const target = 0.3 + Math.random() * 0.6;
    p.check = { npc: n.i, startedAt: now, win, target, tier: tierIndex };
    this.send(p.ws, { t: 'check', win, target, period: tier.periodMs, turns: PICK_TURNS, tier: tierIndex });
  }

  private onStop(p: Player, rawMs: unknown, now: number) {
    const c = p.check;
    if (!c) return;
    p.check = null;
    const ms = Number(rawMs);
    const serverMs = now - c.startedAt;
    // The player's own stopwatch decides where the needle was (so a slow
    // connection doesn't rob them), but it has to agree with ours.
    const tier = MARK_TIERS[c.tier];
    const plausible = Number.isFinite(ms) && ms >= 120 && ms <= serverMs + 150 && serverMs - ms <= 2000 && ms <= tier.periodMs * PICK_TURNS;
    if (!plausible) {
      this.send(p.ws, { t: 'pickres', result: 'nerve', amount: 0, fine: 0 });
      return;
    }
    const needle = (ms / tier.periodMs) % 1;
    if (wheelDistance(needle, c.target) <= c.win / 2 + 0.004) {
      const amount = tier.lootMin + Math.floor(Math.random() * (tier.lootMax - tier.lootMin + 1));
      p.money += amount;
      this.savePlayer(p);
      this.send(p.ws, { t: 'pickres', result: 'hit', amount, fine: 0 });
      this.sendMe(p, { gain: amount });
      return;
    }
    const fine = pickFine(p.skills, p.money);
    p.money -= fine;
    p.heat = Math.min(HEAT_MAX, p.heat + 1);
    this.savePlayer(p);
    this.send(p.ws, { t: 'pickres', result: 'caught', amount: 0, fine });
    this.sendMe(p);
    this.broadcast({ t: 'nsay', i: c.npc, s: ['Hey! Thief!', 'Security!', 'Hands off my wallet!', 'I felt that!'][Math.floor(Math.random() * 4)] });
    this.pop(p, fine ? `Caught! -$${fine}` : 'Caught!', false);
    if (p.heat >= HEAT_MAX) this.send(p.ws, { t: 'toast', s: 'Security has had enough of you. No gambling until tomorrow.' });
  }

  private onSlot(p: Player, rawAt: unknown, rawBet: unknown, now: number) {
    const machine = slotMachines[Number(rawAt)];
    const bet = Number(rawBet);
    if (!machine || !SLOT_BETS.includes(bet) || now - p.lastSlotAt < 900) return;
    const c = objCenter(machine);
    if (!this.near(p, c.x, c.y, 8)) return;
    if (p.heat >= HEAT_MAX) {
      this.send(p.ws, { t: 'toast', s: 'Security is watching you. No gambling until tomorrow.' });
      return;
    }
    if (p.money < bet) {
      this.send(p.ws, { t: 'toast', s: "You can't cover that bet." });
      return;
    }
    p.lastSlotAt = now;
    const reels = [spinReel(Math.random), spinReel(Math.random), spinReel(Math.random)];
    const mult = slotMultiplier(reels);
    const win = bet * mult;
    p.money += win - bet;
    this.savePlayer(p);
    this.send(p.ws, { t: 'slotres', reels, mult, win, bet });
    this.sendMe(p);
    // Friends nearby see the good ones (after the reels have had time to stop).
    if (mult >= 5) setTimeout(() => this.players.get(p.id) === p && this.pop(p, `Slots +$${win}`, true), 1900);
  }

  private onGift(p: Player, rawTo: unknown, rawAmount: unknown) {
    const to = this.players.get(Number(rawTo));
    const amount = Math.floor(Number(rawAmount));
    if (!to || to === p || !Number.isFinite(amount) || amount < 1) return;
    if (Math.hypot(p.x - to.x, p.y - to.y) > 72) {
      this.send(p.ws, { t: 'toast', s: `Get closer to ${to.name} first.` });
      return;
    }
    if (amount > p.money) {
      this.send(p.ws, { t: 'toast', s: "You don't have that much." });
      return;
    }
    p.money -= amount;
    to.money += amount;
    this.savePlayer(p);
    this.savePlayer(to);
    this.sendMe(p);
    this.sendMe(to, { gain: amount });
    this.send(to.ws, { t: 'toast', s: `${p.name} gave you $${amount}.` });
    this.pop(p, `Gave $${amount} to ${to.name}`, true);
  }

  // ----------------------------------------------------------- simulation

  private startTicking() {
    if (this.timer) return;
    const now = Date.now();
    this.lastTick = now;
    this.lastSave = now;
    // NPCs were frozen while the casino was empty; let them pick up where they stood.
    for (const n of this.npcs) {
      n.x = n.tx;
      n.y = n.ty;
      n.startAt = n.arriveAt = now;
      n.nextAt = now + 500 + Math.random() * 6000;
    }
    this.timer = setInterval(() => {
      try {
        this.tick();
      } catch (err) {
        console.error('tick error', err);
      }
    }, TICK_MS);
  }

  private stopTicking() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.saveWorld();
  }

  private tick() {
    const now = Date.now();
    const dt = Math.min(now - this.lastTick, 1000);
    this.lastTick = now;

    // Day clock. It only advances while someone is in the casino.
    this.dayElapsed += dt;
    if (this.dayElapsed >= this.dayLen) this.newDay();

    // Trash cans refill on their own between resets.
    for (let i = 0; i < this.trash.length; i++) {
      const can = this.trash[i];
      if (!can.has && now >= can.refillAt) {
        can.has = true;
        this.broadcast({ t: 'trash', id: i, has: true });
      }
    }

    for (const p of this.players.values()) {
      if (p.busy && now >= p.busy.until) this.finishRummage(p);
      if (p.job && p.job.stage === 'carry' && now > p.job.at + ORDER_EXPIRE_MS) this.endJob(p, 0, false, 'warm');
      // an order nobody mixed: the guest gave up
      if (p.job && p.job.stage === 'mix' && now > p.job.at + 90_000) this.endJob(p, 0, false, 'quit');
      // a pickpocket wheel nobody stopped: the player lost their nerve
      if (p.check && now > p.check.startedAt + MARK_TIERS[p.check.tier].periodMs * PICK_TURNS + 1500) {
        p.check = null;
        this.send(p.ws, { t: 'pickres', result: 'nerve', amount: 0, fine: 0 });
      }
    }

    for (const n of this.npcs) {
      if (now >= n.nextAt) this.npcDecide(n, now);
    }

    for (const table of this.tables.values()) {
      if (!table.active) continue;
      try {
        table.tick(now);
      } catch (err) {
        console.error('table error', table.key, err);
      }
    }

    // money changes reach the database within two seconds
    if (now - this.lastMoneySave >= 2000) {
      this.lastMoneySave = now;
      for (const p of this.players.values()) if (p.moneyDirty) this.savePlayer(p);
    }

    // Position snapshot of everyone who moved since the last tick.
    const moved: [number, number, number, Dir, 0 | 1][] = [];
    for (const p of this.players.values()) {
      if (!p.posDirty) continue;
      p.posDirty = false;
      moved.push([p.id, Math.round(p.x), Math.round(p.y), p.d, p.mv ? 1 : 0]);
    }
    if (moved.length) this.broadcast({ t: 's', p: moved });

    if (now - this.lastSave >= SAVE_EVERY_MS) {
      this.lastSave = now;
      for (const p of this.players.values()) if (p.saveDirty) this.savePlayer(p);
      this.saveWorld();
    }
  }

  private newDay() {
    this.day++;
    this.dayElapsed = 0;
    const now = Date.now();
    for (const can of this.trash) {
      can.has = true;
      can.refillAt = now;
    }
    this.saveWorld();
    this.broadcast({ t: 'day', day: this.day, dayElapsed: 0 });
    // A new day wipes everyone's heat: security changes shift.
    for (const p of this.players.values()) {
      if (p.heat === 0) continue;
      p.heat = 0;
      this.savePlayer(p);
      this.sendMe(p);
    }
    for (const n of this.npcs) n.waryUntil = 0;
  }

  private savePlayer(p: Player) {
    p.saveDirty = false;
    p.moneyDirty = false;
    this.sql.exec(
      'UPDATE accounts SET money = ?, bottles = ?, x = ?, y = ?, skills = ?, heat = ?, heat_day = ?, held = ? WHERE username = ?',
      p.money, p.bottles, p.x, p.y, JSON.stringify(p.skills), p.heat, this.day, p.held, p.key,
    );
  }

  private saveWorld() {
    this.sql.exec("INSERT OR REPLACE INTO world (k, v) VALUES ('day', ?)", String(this.day));
    this.sql.exec("INSERT OR REPLACE INTO world (k, v) VALUES ('dayElapsed', ?)", String(Math.floor(this.dayElapsed)));
  }

  // ----------------------------------------------------------------- NPCs

  private spawnNpcs() {
    const r = rng(20261217);
    // Scatter them over every floor NPCs are allowed on, so busy areas stay busy.
    const spots: [number, number][] = [];
    for (let ty = 0; ty < MAP_H; ty++)
      for (let tx = 0; tx < MAP_W; tx++) {
        const t = tileAt(tx, ty);
        if (!NPC_TILES.has(t)) continue;
        if (t === T.SIDEWALK && r() > 0.25) continue; // only a few people out on the street
        const x = tx * TILE + 8;
        const y = ty * TILE + 11;
        if (!blocked(x, y)) spots.push([x, y]);
      }
    for (let i = 0; i < NPC_COUNT && spots.length; i++) {
      const [x, y] = spots.splice(Math.floor(r() * spots.length), 1)[0];
      this.npcs.push({ i, seed: 100 + i * 7919, x, y, tx: x, ty: y, startAt: 0, arriveAt: 0, nextAt: 0, waryUntil: 0 });
    }
  }

  private npcPos(n: Npc, now: number): { x: number; y: number } {
    if (now >= n.arriveAt || n.arriveAt <= n.startAt) return { x: n.tx, y: n.ty };
    const t = (now - n.startAt) / (n.arriveAt - n.startAt);
    return { x: n.x + (n.tx - n.x) * t, y: n.y + (n.ty - n.y) * t };
  }

  private npcInfo(n: Npc, now: number): NpcInfo {
    const pos = this.npcPos(n, now);
    return { i: n.i, seed: n.seed, x: Math.round(pos.x), y: Math.round(pos.y), tx: Math.round(n.tx), ty: Math.round(n.ty) };
  }

  /** Pick a nearby spot the NPC can stroll to in a straight line. */
  private npcDecide(n: Npc, now: number) {
    n.x = n.tx;
    n.y = n.ty;
    for (let attempt = 0; attempt < 6; attempt++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = (2 + Math.random() * 6) * TILE;
      const tx = Math.round(n.x + Math.cos(ang) * dist);
      const ty = Math.round(n.y + Math.sin(ang) * dist);
      if (blocked(tx, ty)) continue;
      const tile = tileAt(Math.floor(tx / TILE), Math.floor(ty / TILE));
      // Stay out of roped-off, staff-only and back-of-house places.
      if (!NPC_TILES.has(tile)) continue;
      if (tx < TILE || tx > (MAP_W - 1) * TILE) continue;
      if (!lineClear(n.x, n.y, tx, ty)) continue;
      n.tx = tx;
      n.ty = ty;
      n.startAt = now;
      n.arriveAt = now + (Math.hypot(tx - n.x, ty - n.y) / NPC_SPEED) * 1000;
      n.nextAt = n.arriveAt + 1500 + Math.random() * 8000;
      this.broadcast({ t: 'npc', i: n.i, x: Math.round(n.x), y: Math.round(n.y), tx, ty });
      return;
    }
    n.nextAt = now + 2000 + Math.random() * 3000;
  }
}
