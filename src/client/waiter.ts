// The waiter job on the player's side: the drink-mixing screen and the
// "deliver to..." chip on the HUD.

import { bus, shared } from './bus';
import { sfx } from './audio';
import type { Net } from './net';
import type { ServerMsg } from '../shared/protocol';
import { stations } from '../shared/map';
import { GAME_NAMES } from '../shared/games';
import { DRINKS, INGREDIENTS, POUR_ZONE, TICKET_MS, pourLevel, pourScore, qualityWord } from '../shared/waiter';

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
const where = (dest: number) => GAME_NAMES[stations[dest].game];

interface Mix {
  drink: number;
  dest: number;
  picked: number[];
  openedAt: number;
  /** performance.now() when the pour needle started, or 0 while still choosing */
  pourAt: number;
  stoppedMs: number | null;
  raf: number;
  hideTimer: number;
}
let mix: Mix | null = null;

function show() {
  shared.screen = 'mix';
  $('mix').hidden = false;
  bus.emit('ui-changed');
}
function hide() {
  $('mix').hidden = true;
  if (shared.screen === 'mix') shared.screen = null;
  bus.emit('ui-changed');
}
function closeMix() {
  if (!mix) return;
  cancelAnimationFrame(mix.raf);
  clearTimeout(mix.hideTimer);
  mix = null;
  hide();
}

function drawGlass() {
  const m = mix;
  if (!m) return;
  const cv = $<HTMLCanvasElement>('mix-glass');
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const W = 90, H = 190;
  if (cv.width !== W * dpr) {
    cv.width = W * dpr;
    cv.height = H * dpr;
  }
  const c = cv.getContext('2d')!;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, H);
  const top = 12, bottom = H - 14, left = 20, right = W - 20;
  const yOf = (lvl: number) => bottom - lvl * (bottom - top);
  const ms = m.pourAt ? (m.stoppedMs ?? performance.now() - m.pourAt) : 0;
  const level = m.pourAt ? pourLevel(ms) : 0;
  // glass
  c.fillStyle = 'rgba(255,255,255,0.10)';
  c.fillRect(left, top, right - left, bottom - top);
  // drink
  if (m.pourAt) {
    c.fillStyle = DRINKS[m.drink].color;
    c.fillRect(left, yOf(level), right - left, bottom - yOf(level));
    c.fillStyle = 'rgba(255,255,255,0.35)';
    c.fillRect(left, yOf(level), right - left, 3);
  }
  // the fill line
  c.fillStyle = 'rgba(242, 201, 76, 0.38)';
  c.fillRect(left - 8, yOf(POUR_ZONE[1]), right - left + 16, yOf(POUR_ZONE[0]) - yOf(POUR_ZONE[1]));
  c.strokeStyle = '#f2c94c';
  c.lineWidth = 2;
  c.setLineDash([5, 4]);
  for (const z of POUR_ZONE) {
    c.beginPath();
    c.moveTo(left - 8, yOf(z));
    c.lineTo(right + 8, yOf(z));
    c.stroke();
  }
  c.setLineDash([]);
  // outline
  c.strokeStyle = '#fffdf5';
  c.lineWidth = 4;
  c.beginPath();
  c.moveTo(left, top - 4);
  c.lineTo(left, bottom);
  c.lineTo(right, bottom);
  c.lineTo(right, top - 4);
  c.stroke();
  if (m.pourAt && m.stoppedMs === null) m.raf = requestAnimationFrame(drawGlass);
}

function render() {
  const m = mix;
  if (!m) return;
  const d = DRINKS[m.drink];
  const hidden = performance.now() - m.openedAt >= TICKET_MS;
  $('mix-name').textContent = d.name;
  $('mix-for').textContent = `For a guest at: ${where(m.dest)}`;
  $('mix-recipe').innerHTML = hidden
    ? '<span class="mix-q">?</span><span class="mix-q">?</span><span class="mix-q">?</span>'
    : d.ing.map((i) => `<span class="mix-ing"><i style="background:${INGREDIENTS[i].color}"></i>${INGREDIENTS[i].name}</span>`).join('');
  $('mix-recipe').classList.toggle('hid', hidden);
  const shelf = $('mix-shelf');
  shelf.innerHTML = INGREDIENTS.map((g, i) => `<button type="button" data-i="${i}" class="${m.picked.includes(i) ? 'on' : ''}" ${m.pourAt ? 'disabled' : ''}><i style="background:${g.color}"></i>${g.name}</button>`).join('');
  $('mix-msg').textContent = m.stoppedMs !== null ? '' : m.pourAt ? 'Tap to stop the pour on the gold line!' : hidden ? `From memory: pick ${3 - m.picked.length} more` : `Memorise it! Pick ${3 - m.picked.length} more`;
}

function startPour() {
  const m = mix;
  if (!m || m.pourAt) return;
  m.pourAt = performance.now();
  render();
  drawGlass();
}

function stopPour(net: Net) {
  const m = mix;
  if (!m || !m.pourAt || m.stoppedMs !== null) return;
  const ms = performance.now() - m.pourAt;
  if (ms < 150) return; // the tap that picked the last ingredient
  m.stoppedMs = ms;
  cancelAnimationFrame(m.raf);
  drawGlass();
  const score = pourScore(pourLevel(ms));
  if (score === 1) sfx.found();
  else if (score > 0) sfx.pop();
  else sfx.deny();
  $('mix-msg').textContent = score === 1 ? 'Right on the line!' : score > 0 ? 'Close enough.' : pourLevel(ms) > POUR_ZONE[1] ? 'Spilled it!' : 'A bit stingy...';
  net.send({ t: 'job', a: 'mix', ing: m.picked, ms: Math.round(ms) });
}

function openMix(drink: number, dest: number) {
  closeMix();
  mix = { drink, dest, picked: [], openedAt: performance.now(), pourAt: 0, stoppedMs: null, raf: 0, hideTimer: 0 };
  mix.hideTimer = window.setTimeout(() => {
    if (mix && !mix.pourAt) render();
  }, TICKET_MS + 20);
  render();
  drawGlass();
  show();
  sfx.chime();
}

// ------------------------------------------------------------ HUD chip
let chipTimer = 0;
function drawChip() {
  const j = shared.job;
  const chip = $('jobchip');
  chip.hidden = !j;
  if (!j) return;
  const left = Math.max(0, j.expireAt - performance.now());
  const fast = performance.now() <= j.parAt;
  const s = Math.ceil(left / 1000);
  chip.innerHTML = `<i style="background:${DRINKS[j.drink].color}"></i><span>${DRINKS[j.drink].name} to ${where(j.dest)}</span><b class="${fast ? 'fast' : ''}">${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}</b>`;
}

export function initWaiter(net: Net) {
  bus.on('net', (m: ServerMsg) => {
    if (m.t === 'order') openMix(m.drink, m.dest);
    else if (m.t === 'carry') {
      const now = performance.now();
      shared.job = { drink: m.drink, dest: m.dest, q: m.q, parAt: now + m.par, expireAt: now + m.expire };
      const word = qualityWord(m.q);
      window.setTimeout(() => {
        closeMix();
        bus.emit('toast', `${word} ${DRINKS[m.drink].name}. Take it to ${where(m.dest)}. Be quick for a bigger tip!`);
      }, 700);
      drawChip();
      bus.emit('job-changed');
    } else if (m.t === 'jobdone') {
      shared.job = null;
      closeMix();
      drawChip();
      bus.emit('job-changed');
      if (m.why === 'served') {
        sfx.coin();
        bus.emit('toast', `Served! $${m.tip} tip${m.fast ? ' (fast service bonus)' : ''}.`);
      } else if (m.why === 'warm') {
        sfx.deny();
        bus.emit('toast', 'The drink went warm. No tip. Grab a new order at the bar.');
      }
    } else if (m.t === 'welcome') {
      shared.job = null;
      closeMix();
      drawChip();
      bus.emit('job-changed');
    }
  });
  $('mix-shelf').addEventListener('pointerdown', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    const m = mix;
    if (!b || !m || m.pourAt) return;
    e.preventDefault();
    e.stopPropagation();
    const i = Number(b.dataset.i);
    if (m.picked.includes(i)) m.picked = m.picked.filter((x) => x !== i);
    else if (m.picked.length < 3) m.picked.push(i);
    sfx.pop();
    render();
    if (m.picked.length === 3) window.setTimeout(startPour, 450);
  });
  $('mix-quit').addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (mix && mix.stoppedMs === null) net.send({ t: 'job', a: 'quit' });
  });
  $('mix').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    stopPour(net);
  });
  bus.on('screen-action', () => {
    if (shared.screen === 'mix') stopPour(net);
  });
  chipTimer = window.setInterval(drawChip, 500);
  void chipTimer;
}
