// Shared pieces for the table game screens: cards, chips, countdown bars.

import { RANKS, SUITS, rankOf, suitOf } from '../../shared/cards';
import { sfx } from '../audio';

export interface GameCtx {
  body: HTMLElement;
  foot: HTMLElement;
  /** send an action to the table */
  send(a: string, m?: Record<string, unknown>): void;
  /** what the action button / E key does right now (null = nothing) */
  setAction(label: string | null): void;
}

export interface GameUI {
  mount(ctx: GameCtx): void;
  update(s: any): void;
  /** action button or E key */
  action?(): void;
  /** any other key, by KeyboardEvent.code */
  key?(code: string): void;
  ev?(e: any): void;
  unmount?(): void;
}

export const money = (n: number) => '$' + Math.round(n).toLocaleString('en-US');
export const q = <E extends HTMLElement = HTMLElement>(root: ParentNode, sel: string) => root.querySelector(sel) as E;

export function h(html: string): HTMLElement {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
}

export function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

/** A playing card (c < 0 draws the back). */
export function cardHTML(c: number, cls = '', delayMs = 0): string {
  const style = delayMs ? ` style="animation-delay:${delayMs}ms"` : '';
  if (c < 0) return `<span class="pcard back ${cls}"${style}></span>`;
  const suit = suitOf(c);
  return `<span class="pcard ${suit === 1 || suit === 2 ? 'red' : ''} ${cls}"${style}><b>${RANKS[rankOf(c)]}</b><i>${SUITS[suit]}\uFE0E</i></span>`;
}

/** A bar that drains as time runs out. */
export class Countdown {
  el = h('<div class="cd"><i></i></div>');
  private total = 1;
  set(leftMs: number, totalMs?: number) {
    const bar = this.el.firstElementChild as HTMLElement;
    if (leftMs <= 0) {
      this.el.classList.add('off');
      return;
    }
    if (totalMs) this.total = totalMs;
    else if (leftMs > this.total) this.total = leftMs;
    this.el.classList.remove('off');
    bar.style.transition = 'none';
    bar.style.width = `${Math.min(100, (leftMs / this.total) * 100)}%`;
    void bar.offsetWidth;
    bar.style.transition = `width ${leftMs}ms linear`;
    bar.style.width = '0%';
  }
}

/** A row of chip buttons; remembers which one is selected. */
export function chipRow(values: number[], start = values[1] ?? values[0]) {
  let value = start;
  const el = h('<div class="chips"></div>');
  const draw = () => {
    el.textContent = '';
    for (const v of values) {
      const b = h(`<button type="button" class="chipbtn c${v} ${v === value ? 'on' : ''}">${v}</button>`);
      b.addEventListener('click', () => {
        value = v;
        sfx.pop();
        draw();
      });
      el.appendChild(b);
    }
  };
  draw();
  return { el, value: () => value };
}

/**
 * The standard footer for "everyone bets, then it runs" games:
 * chips, clear, a status line, a countdown and a start-now button when you're alone.
 */
export function betFoot(ctx: GameCtx, chips: number[], goLabel: string) {
  const row = chipRow(chips);
  const msg = h('<div class="tmsg"></div>');
  const clear = h('<button type="button" class="plain">Clear</button>');
  const go = h(`<button type="button" class="primary small">${goLabel} now</button>`);
  const cd = new Countdown();
  const wrap = h('<div class="betfoot"></div>');
  const right = h('<div class="bf-right"></div>');
  right.append(clear, go);
  wrap.append(row.el, msg, right);
  ctx.foot.append(cd.el, wrap);
  clear.addEventListener('click', () => ctx.send('clear'));
  go.addEventListener('click', () => ctx.send('go'));
  let canGo = false;
  return {
    chip: row.value,
    el: wrap,
    /** s is a round-table state; text is the status line */
    update(s: any, text: string, cls = '') {
      const betting = s.phase === 'bet';
      const hasBet = Object.keys(s.mine ?? {}).length > 0;
      msg.textContent = text;
      msg.className = 'tmsg ' + cls;
      row.el.style.visibility = betting ? 'visible' : 'hidden';
      clear.hidden = !betting || !hasBet;
      canGo = betting && hasBet && !!s.solo;
      go.hidden = !canGo;
      cd.set(betting ? s.left : 0);
      ctx.setAction(canGo ? goLabel : null);
    },
    go() {
      if (canGo) ctx.send('go');
    },
  };
}

/** "You won $X" / "You lost $X" for a finished round (won = net, or null if you didn't bet). */
export function wonText(won: number | null): [string, string] {
  if (won === null) return ['', ''];
  if (won > 0) return [` · You won ${money(won)}`, 'good'];
  if (won < 0) return [` · You lost ${money(-won)}`, 'bad'];
  return [' · You broke even', ''];
}

/** Show my chips and everyone else's on a betting spot (expects .chip.mine and .chip.oth inside). */
export function setSpotChips(root: ParentNode, s: any) {
  root.querySelectorAll<HTMLElement>('[data-spot]').forEach((cell) => {
    const spot = cell.dataset.spot!;
    const mine = cell.querySelector<HTMLElement>('.chip.mine');
    const oth = cell.querySelector<HTMLElement>('.chip.oth');
    const m = s.mine?.[spot] ?? 0;
    const o = s.others?.[spot] ?? 0;
    if (mine) {
      if (m && mine.textContent !== String(m)) {
        mine.classList.remove('plop');
        void mine.offsetWidth;
        mine.classList.add('plop');
      }
      mine.textContent = m ? String(m) : '';
      mine.hidden = !m;
    }
    if (oth) {
      oth.textContent = o ? String(o) : '';
      oth.hidden = !o;
    }
  });
}

/**
 * A wheel made of coloured wedges that spins to land a chosen wedge under the
 * pointer at the top. Used by roulette and the prize wheel.
 */
export function makeWheel(labels: string[], colors: string[]) {
  const n = labels.length;
  const seg = 360 / n;
  const el = h('<div class="wheel-wrap"><div class="wheel"></div><div class="wpointer"></div><div class="wcenter"></div></div>');
  const wheel = el.firstElementChild as HTMLElement;
  const center = q(el, '.wcenter');
  wheel.style.background = `conic-gradient(from ${-seg / 2}deg, ${colors.map((c, i) => `${c} ${i * seg}deg ${(i + 1) * seg}deg`).join(', ')})`;
  labels.forEach((text, i) => {
    const s = h(`<span class="wlabel" style="transform: rotate(${i * seg}deg) translateY(calc(var(--wr) * -0.86))">${text}</span>`);
    wheel.appendChild(s);
  });
  let rot = 0;
  return {
    el,
    /** spin for `ms`, ending on wedge `index` */
    spin(index: number, ms: number) {
      const turns = 5;
      rot = Math.floor(rot / 360) * 360 - 360 * turns - index * seg;
      wheel.style.transition = `transform ${ms}ms cubic-bezier(0.12, 0.6, 0.18, 1)`;
      wheel.style.transform = `rotate(${rot}deg)`;
      center.textContent = '';
      center.className = 'wcenter';
    },
    /** jump straight to a wedge (joined mid-round) */
    set(index: number) {
      rot = Math.floor(rot / 360) * 360 - index * seg;
      wheel.style.transition = 'none';
      wheel.style.transform = `rotate(${rot}deg)`;
    },
    show(text: string, color: string) {
      center.textContent = text;
      center.style.background = color;
      center.className = 'wcenter on';
    },
  };
}
