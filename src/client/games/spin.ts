// Roulette and the prize wheel.

import { CHIPS, ROULETTE_ORDER, ROULETTE_RED, WHEEL_SEGMENTS, WHEEL_SPOTS } from '../../shared/games';
import { sfx } from '../audio';
import { betFoot, h, makeWheel, q, setSpotChips, wonText, type GameCtx, type GameUI } from './kit';

const RED = '#c0392b';
const BLACK = '#22222e';
const GREEN = '#1f9d6b';
const numColor = (n: number) => (n === 0 ? GREEN : ROULETTE_RED.has(n) ? RED : BLACK);
const CHIPS_HTML = '<i class="chip mine" hidden></i><i class="chip oth" hidden></i>';

export function roulette(): GameUI {
  let ctx: GameCtx;
  let foot: ReturnType<typeof betFoot>;
  let last = '';
  const wheel = makeWheel(ROULETTE_ORDER.map(String), ROULETTE_ORDER.map(numColor));

  return {
    mount(c) {
      ctx = c;
      const root = h('<div class="rl"><div class="rl-left"></div><div class="rl-right"><div class="rgrid"></div><div class="feed"></div></div></div>');
      const left = q(root, '.rl-left');
      left.append(wheel.el, h('<div class="hist"></div>'));
      const grid = q(root, '.rgrid');
      const cell = (spot: string, label: string, cls: string, style: string) => grid.appendChild(h(`<button type="button" class="cell ${cls}" data-spot="${spot}" style="${style}"><span>${label}</span>${CHIPS_HTML}</button>`));
      cell('n0', '0', 'green', 'grid-column:1;grid-row:1 / span 3');
      for (let col = 0; col < 12; col++)
        for (let row = 0; row < 3; row++) {
          const n = 3 * (col + 1) - row;
          cell('n' + n, String(n), ROULETTE_RED.has(n) ? 'red' : 'black', `grid-column:${col + 2};grid-row:${row + 1}`);
        }
      ['c3', 'c2', 'c1'].forEach((sp, row) => cell(sp, '2:1', 'out', `grid-column:14;grid-row:${row + 1}`));
      ['d1', 'd2', 'd3'].forEach((sp, i) => cell(sp, ['1st 12', '2nd 12', '3rd 12'][i], 'out', `grid-column:${2 + i * 4} / span 4;grid-row:4`));
      [['low', '1-18', 'out'], ['even', 'EVEN', 'out'], ['red', 'RED', 'red'], ['black', 'BLACK', 'black'], ['odd', 'ODD', 'out'], ['high', '19-36', 'out']].forEach(([sp, label, cls], i) =>
        cell(sp, label, cls, `grid-column:${2 + i * 2} / span 2;grid-row:5`),
      );
      grid.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('[data-spot]');
        if (!b) return;
        sfx.pop();
        ctx.send('bet', { spot: b.dataset.spot, amt: foot.chip() });
      });
      ctx.body.appendChild(root);
      foot = betFoot(ctx, CHIPS, 'Spin');
    },
    update(s) {
      const body = ctx.body;
      setSpotChips(body, s);
      body.querySelectorAll('.cell.hit').forEach((c) => c.classList.remove('hit'));
      const idx = s.result === null ? -1 : ROULETTE_ORDER.indexOf(s.result);
      if (s.phase === 'run' && last !== 'run') {
        if (last === '') wheel.set(idx);
        else wheel.spin(idx, Math.max(600, s.left - 500));
      } else if (s.phase === 'result') {
        if (last !== 'run') wheel.set(idx);
        wheel.show(String(s.result), numColor(s.result));
        q(body, `[data-spot="n${s.result}"]`)?.classList.add('hit');
        if (last !== 'result') s.won > 0 ? sfx.coin() : sfx.pop();
      }
      q(body, '.hist').innerHTML = (s.history as number[]).map((n) => `<i style="background:${numColor(n)}">${n}</i>`).join('');
      q(body, '.feed').textContent = (s.feed as string[]).join('  ·  ');
      let text = s.left > 0 ? 'Place your bets' : 'Bet to start the wheel';
      let cls = '';
      if (s.phase === 'run') text = 'No more bets';
      else if (s.phase === 'result') {
        const [w, c2] = wonText(s.won);
        text = `${s.result} ${s.result === 0 ? 'green' : ROULETTE_RED.has(s.result) ? 'red' : 'black'}${w}`;
        cls = c2;
      }
      foot.update(s, text, cls);
      last = s.phase;
    },
    action() {
      foot.go();
    },
  };
}

const WHEEL_COLORS: Record<string, string> = { x2: '#2f6fd0', x3: '#1f9d6b', x7: '#8e44ad', x11: '#e67e22', x22: '#c0392b' };

export function prizeWheel(): GameUI {
  let ctx: GameCtx;
  let foot: ReturnType<typeof betFoot>;
  let last = '';
  const wheel = makeWheel(WHEEL_SEGMENTS, WHEEL_SEGMENTS.map((s) => WHEEL_COLORS[s]));

  return {
    mount(c) {
      ctx = c;
      const root = h('<div class="pw"><div class="pw-left"></div><div class="pw-right"><div class="pw-spots"></div><div class="hist"></div><div class="feed"></div></div></div>');
      wheel.el.classList.add('big');
      q(root, '.pw-left').appendChild(wheel.el);
      const spots = q(root, '.pw-spots');
      for (const sp of WHEEL_SPOTS) {
        const count = WHEEL_SEGMENTS.filter((x) => x === sp).length;
        spots.appendChild(h(`<button type="button" class="pwspot" data-spot="${sp}" style="background:${WHEEL_COLORS[sp]}"><b>${sp}</b><small>pays ${Number(sp.slice(1)) - 1} to 1 · ${count} of 24</small>${CHIPS_HTML}</button>`));
      }
      spots.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('[data-spot]');
        if (!b) return;
        sfx.pop();
        ctx.send('bet', { spot: b.dataset.spot, amt: foot.chip() });
      });
      ctx.body.appendChild(root);
      foot = betFoot(ctx, CHIPS, 'Spin');
    },
    update(s) {
      const body = ctx.body;
      setSpotChips(body, s);
      body.querySelectorAll('.pwspot.hit').forEach((c) => c.classList.remove('hit'));
      const sym = s.result === null ? '' : WHEEL_SEGMENTS[s.result];
      if (s.phase === 'run' && last !== 'run') {
        if (last === '') wheel.set(s.result);
        else wheel.spin(s.result, Math.max(600, s.left - 500));
      } else if (s.phase === 'result') {
        if (last !== 'run') wheel.set(s.result);
        wheel.show(sym, WHEEL_COLORS[sym]);
        q(body, `[data-spot="${sym}"]`)?.classList.add('hit');
        if (last !== 'result') s.won > 0 ? sfx.coin() : sfx.pop();
      }
      q(body, '.hist').innerHTML = (s.history as string[]).map((x) => `<i style="background:${WHEEL_COLORS[x]}">${x}</i>`).join('');
      q(body, '.feed').textContent = (s.feed as string[]).join('  ·  ');
      let text = s.left > 0 ? 'Place your bets' : 'Bet to start the wheel';
      let cls = '';
      if (s.phase === 'run') text = 'No more bets';
      else if (s.phase === 'result') {
        const [w, c2] = wonText(s.won);
        text = `Landed on ${sym}${w}`;
        cls = c2;
      }
      foot.update(s, text, cls);
      last = s.phase;
    },
    action() {
      foot.go();
    },
  };
}
