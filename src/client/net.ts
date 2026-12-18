// Connection to the casino server: sign-in requests over HTTP, then one
// WebSocket that reconnects by itself if the connection drops.

import type { AuthResponse, ClientMsg, ServerMsg } from '../shared/protocol';

// By default the game talks to whatever served the page. Set VITE_SERVER_URL at
// build time only if the page is hosted somewhere else (e.g. GitHub Pages).
const SERVER: string = ((import.meta.env.VITE_SERVER_URL as string | undefined) ?? '').replace(/\/$/, '') || location.origin;
const WS_URL = SERVER.replace(/^http/, 'ws') + '/ws';

export type NetStatus = 'connecting' | 'online' | 'reconnecting' | 'closed';

export async function authRequest(mode: 'login' | 'register', username: string, pin: string): Promise<AuthResponse> {
  try {
    const res = await fetch(`${SERVER}/api/${mode}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, pin }),
    });
    return (await res.json()) as AuthResponse;
  } catch {
    return { ok: false, error: "Can't reach the casino server. Check your connection." };
  }
}

export async function serverStatus(): Promise<{ players: number; max: number } | null> {
  try {
    const res = await fetch(`${SERVER}/api/status`);
    const j = (await res.json()) as { ok: boolean; players: number; max: number };
    return j.ok ? j : null;
  } catch {
    return null;
  }
}

export class Net {
  status: NetStatus = 'closed';
  /** round-trip time in ms, or -1 before the first measurement */
  ping = -1;

  onStatus: (s: NetStatus) => void = () => {};
  onKick: (why: string) => void = () => {};
  /** Messages for the HUD (always delivered). */
  onMessage: (m: ServerMsg) => void = () => {};

  private ws: WebSocket | null = null;
  private token = '';
  private wantOpen = false;
  private retry = 0;
  private retryTimer: number | undefined;
  private pingTimer: number | undefined;
  private pingSeq = 0;
  private pingSent = new Map<number, number>();

  // Messages for the game world are held until the scene is ready for them.
  private gameHandler: ((m: ServerMsg) => void) | null = null;
  private queue: ServerMsg[] = [];

  setGameHandler(fn: (m: ServerMsg) => void) {
    this.gameHandler = fn;
    const q = this.queue;
    this.queue = [];
    q.forEach(fn);
  }

  connect(token: string) {
    this.token = token;
    this.wantOpen = true;
    this.retry = 0;
    this.open();
  }

  close() {
    this.wantOpen = false;
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    this.ws?.close();
    this.ws = null;
    this.setStatus('closed');
  }

  send(m: ClientMsg) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private setStatus(s: NetStatus) {
    if (this.status === s) return;
    this.status = s;
    this.onStatus(s);
  }

  private open() {
    clearTimeout(this.retryTimer);
    this.setStatus(this.retry === 0 ? 'connecting' : 'reconnecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(WS_URL);
    } catch {
      this.scheduleRetry();
      return;
    }
    this.ws = ws;
    ws.addEventListener('open', () => {
      if (this.ws !== ws) return;
      ws.send(JSON.stringify({ t: 'auth', token: this.token }));
    });
    ws.addEventListener('message', (ev) => {
      if (this.ws !== ws) return;
      let m: ServerMsg;
      try {
        m = JSON.parse(ev.data as string) as ServerMsg;
      } catch {
        return;
      }
      this.handle(m);
    });
    const down = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      clearInterval(this.pingTimer);
      if (this.wantOpen) this.scheduleRetry();
    };
    ws.addEventListener('close', down);
    ws.addEventListener('error', down);
  }

  private scheduleRetry() {
    this.setStatus('reconnecting');
    const delay = Math.min(5000, 500 * Math.pow(1.7, this.retry++));
    this.retryTimer = window.setTimeout(() => this.open(), delay);
  }

  private handle(m: ServerMsg) {
    if (m.t === 'pong') {
      const sent = this.pingSent.get(m.n);
      if (sent !== undefined) {
        this.ping = Math.round(performance.now() - sent);
        this.pingSent.delete(m.n);
      }
      return;
    }
    if (m.t === 'kick') {
      // The server asked us to leave: don't auto-reconnect.
      this.wantOpen = false;
      this.close();
      this.onKick(m.why);
      return;
    }
    if (m.t === 'welcome') {
      this.retry = 0;
      this.setStatus('online');
      clearInterval(this.pingTimer);
      this.pingSent.clear();
      const beat = () => {
        const n = ++this.pingSeq;
        this.pingSent.set(n, performance.now());
        if (this.pingSent.size > 8) this.pingSent.clear();
        this.send({ t: 'ping', n });
      };
      beat();
      this.pingTimer = window.setInterval(beat, 3000);
    }
    this.onMessage(m);
    if (this.gameHandler) this.gameHandler(m);
    else this.queue.push(m);
  }
}
