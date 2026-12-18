// Worker entry point. Static files (the game page) are served by Cloudflare's
// asset handler; everything under /api and /ws goes to the single Durable
// Object that *is* the casino.

import { Casino } from './casino';

export { Casino };

export interface Env {
  CASINO: DurableObjectNamespace<Casino>;
  ASSETS: Fetcher;
  /** Optional secret. Set it in the Cloudflare dashboard to enable PIN resets. */
  ADMIN_KEY?: string;
  /** Optional override of the in-game day length, in milliseconds (handy for testing resets). */
  DAY_LENGTH_MS?: string;
  /** Optional: money a brand-new account starts with (default 0). Useful while testing games. */
  START_MONEY?: string;
}

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/') || url.pathname === '/ws') {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
      const stub = env.CASINO.get(env.CASINO.idFromName('main'));
      const res = await stub.fetch(request);
      if (res.status === 101) return res; // WebSocket upgrade: pass through untouched
      const out = new Response(res.body, res);
      for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
      return out;
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
