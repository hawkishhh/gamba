// Game screens that take over from the top-down view: the pickpocket timing
// wheel, the slot machine and the skill tree.

import { bus, shared } from './bus';
import { sfx } from './audio';
import type { Net } from './net';
import { drawSlotSymbol } from './game/art';
import { HEAT_MAX, MARK_TIERS, SKILLS, SLOT_BETS, SLOT_SYMBOLS, SLOT_TRIPLE, buyBlocker, lvl, type SkillDef } from '../shared/economy';
import type { ServerMsg } from '../shared/protocol';

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;

function show(id: string) {
  shared.screen = id;
  document.body.classList.toggle('modal', id === 'skills');
  $(id).hidden = false;
  bus.emit('ui-changed');
}

function hide(id: string) {
  $(id).hidden = true;
  if (shared.screen === id) shared.screen = null;
  if (id === 'skills') document.body.classList.remove('modal');
  bus.emit('ui-changed');
}

// ============================================================ timing wheel

interface Wheel {
  win: number;
  target: number;
  period: number;
  turns: number;
  /** performance.now() at which the needle starts moving */
  start: number;
  stoppedAt: number | null;
  raf: number;
  lastTurn: number;
}

let wheel: Wheel | null = null;
const READY_MS = 500;

function drawWheel() {
  const w = wheel;
  if (!w) return;
  const cv = $<HTMLCanvasElement>('wheel-canvas');
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  if (cv.width !== 240 * dpr) {
    cv.width = 240 * dpr;
    cv.height = 240 * dpr;
  }
  const c = cv.getContext('2d')!;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, 240, 240);
  const now = performance.now();
  const elapsed = Math.max(0, (w.stoppedAt ?? now) - w.start);
  const frac = (elapsed / w.period) % 1;
  const TOP = -Math.PI / 2;
  const ang = (f: number) => TOP + f * Math.PI * 2;

  // dial
  c.fillStyle = '#241a2b';
  c.beginPath();
  c.arc(120, 120, 112, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#3b3049';
  c.beginPath();
  c.arc(120, 120, 102, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#2c2236';
  c.beginPath();
  c.arc(120, 120, 62, 0, Math.PI * 2);
  c.fill();
  // tick marks
  c.strokeStyle = '#5a4a6e';
  c.lineWidth = 3;
  for (let i = 0; i < 24; i++) {
    const a = ang(i / 24);
    c.beginPath();
    c.moveTo(120 + Math.cos(a) * 94, 120 + Math.sin(a) * 94);
    c.lineTo(120 + Math.cos(a) * 101, 120 + Math.sin(a) * 101);
    c.stroke();
  }
  // the sweet spot (square ends, so what you see is exactly what counts)
  c.lineCap = 'butt';
  c.strokeStyle = '#f2c94c';
  c.lineWidth = 38;
  c.beginPath();
  c.arc(120, 120, 82, ang(w.target - w.win / 2), ang(w.target + w.win / 2));
  c.stroke();
  c.strokeStyle = '#fff2a8';
  c.lineWidth = 4;
  c.beginPath();
  c.arc(120, 120, 100, ang(w.target - w.win / 2), ang(w.target + w.win / 2));
  c.stroke();
  // needle
  const a = ang(frac);
  c.strokeStyle = '#241a2b';
  c.lineWidth = 10;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(120, 120);
  c.lineTo(120 + Math.cos(a) * 100, 120 + Math.sin(a) * 100);
  c.stroke();
  c.strokeStyle = w.stoppedAt ? '#ff7ab8' : '#fffdf5';
  c.lineWidth = 5;
  c.beginPath();
  c.moveTo(120, 120);
  c.lineTo(120 + Math.cos(a) * 100, 120 + Math.sin(a) * 100);
  c.stroke();
  c.fillStyle = '#f2c94c';
  c.beginPath();
  c.arc(120, 120, 11, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = '#241a2b';
  c.lineWidth = 4;
  c.stroke();
  // turns remaining
  const used = Math.floor(elapsed / w.period);
  for (let i = 0; i < w.turns; i++) {
    c.fillStyle = i < w.turns - used ? '#9bf0a8' : '#5a4a6e';
    c.fillRect(120 - w.turns * 9 + i * 18 + 3, 150, 12, 6);
  }
}

function wheelLoop(net: Net) {
  const w = wheel;
  if (!w) return;
  const now = performance.now();
  if (w.stoppedAt === null && now >= w.start) {
    const turn = Math.floor((now - w.start) / w.period);
    if (turn !== w.lastTurn) {
      w.lastTurn = turn;
      sfx.pop();
    }
    if (now - w.start > w.period * w.turns) {
      // never pressed: tell the server we froze up
      w.stoppedAt = w.start + w.period * w.turns;
      net.send({ t: 'stop', ms: -1 });
    }
  }
  drawWheel();
  w.raf = requestAnimationFrame(() => wheelLoop(net));
}

function openWheel(m: Extract<ServerMsg, { t: 'check' }>, net: Net) {
  wheel = { win: m.win, target: m.target, period: m.period, turns: m.turns, start: performance.now() + READY_MS, stoppedAt: null, raf: 0, lastTurn: -1 };
  const msg = $('wheel-msg');
  msg.className = 'wheel-msg';
  msg.textContent = matchMedia('(pointer: coarse)').matches ? 'Tap when the needle is on gold' : 'Press E when the needle is on gold';
  const tier = MARK_TIERS[m.tier] ?? MARK_TIERS[0];
  document.querySelector('#wheel .wheel-title')!.textContent = `${tier.name} · $${tier.lootMin}-${tier.lootMax}`;
  $('wheel').classList.remove('shake');
  show('wheel');
  wheelLoop(net);
}

function stopWheel(net: Net) {
  const w = wheel;
  if (!w || w.stoppedAt !== null) return;
  const now = performance.now();
  if (now < w.start) return; // still in the "get ready" beat
  w.stoppedAt = now;
  net.send({ t: 'stop', ms: Math.round(now - w.start) });
}

function wheelResult(m: Extract<ServerMsg, { t: 'pickres' }>) {
  const msg = $('wheel-msg');
  if (m.result === 'hit') {
    msg.className = 'wheel-msg good';
    msg.textContent = `Got $${m.amount}!`;
  } else if (m.result === 'caught') {
    msg.className = 'wheel-msg bad';
    msg.textContent = m.fine ? `Caught! Fined $${m.fine}` : 'Caught!';
    $('wheel').classList.add('shake');
    sfx.deny();
  } else {
    msg.className = 'wheel-msg';
    msg.textContent = 'You lost your nerve.';
  }
  if (wheel && wheel.stoppedAt === null) wheel.stoppedAt = performance.now();
  setTimeout(() => {
    if (wheel) cancelAnimationFrame(wheel.raf);
    wheel = null;
    hide('wheel');
  }, 1100);
}

// ============================================================ slot machine

let symbolUrls: string[] = [];
const slot = { at: 0, bet: SLOT_BETS[0], spinning: false, t0: 0, shown: [4, 4, 4], blur: 0, giveUp: 0 };

function reelEl(i: number) {
  return $<HTMLImageElement>('reel' + i);
}

function drawBets() {
  const box = $('slot-bets');
  box.textContent = '';
  for (const b of SLOT_BETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '$' + b;
    btn.className = b === slot.bet ? 'on' : '';
    btn.disabled = slot.spinning;
    btn.addEventListener('click', () => {
      slot.bet = b;
      drawBets();
    });
    box.appendChild(btn);
  }
  $<HTMLButtonElement>('slot-spin').disabled = slot.spinning;
  $<HTMLButtonElement>('slot-leave').disabled = slot.spinning;
}

function slotMsg(text: string, win = false) {
  const el = $('slot-msg');
  el.className = 'slot-msg' + (win ? ' win' : '');
  void el.offsetWidth;
  el.textContent = text;
}

function openSlots(at: number) {
  slot.at = at;
  slot.spinning = false;
  $('slot-balance').textContent = '$' + shared.money.toLocaleString('en-US');
  for (let i = 0; i < 3; i++) {
    reelEl(i).src = symbolUrls[slot.shown[i]];
    reelEl(i).parentElement!.className = 'reel';
  }
  slotMsg(shared.heat >= HEAT_MAX ? 'Security has barred you until tomorrow.' : shared.money < 1 ? "You're broke. Go earn some money." : 'Match three to win');
  drawBets();
  show('slots');
}

function endSpin() {
  slot.spinning = false;
  clearInterval(slot.blur);
  clearTimeout(slot.giveUp);
  shared.holdStats = false;
  bus.emit('stats-flush');
  $('slot-balance').textContent = '$' + shared.money.toLocaleString('en-US');
  drawBets();
}

function spin(net: Net) {
  if (slot.spinning || shared.screen !== 'slots') return;
  if (shared.heat >= HEAT_MAX) {
    sfx.deny();
    slotMsg('Security has barred you until tomorrow.');
    return;
  }
  if (shared.money < slot.bet) {
    sfx.deny();
    slotMsg(shared.money < 1 ? "You're broke. Go earn some money." : "You can't cover that bet.");
    return;
  }
  slot.spinning = true;
  slot.t0 = performance.now();
  shared.holdStats = true; // don't let the money counter spoil the result
  $('slot-balance').textContent = '$' + (shared.money - slot.bet).toLocaleString('en-US');
  slotMsg('\u00a0');
  drawBets();
  for (let i = 0; i < 3; i++) reelEl(i).parentElement!.className = 'reel spin';
  slot.blur = window.setInterval(() => {
    for (let i = 0; i < 3; i++) if (reelEl(i).parentElement!.classList.contains('spin')) reelEl(i).src = symbolUrls[Math.floor(Math.random() * 6)];
  }, 80);
  net.send({ t: 'slot', at: slot.at, bet: slot.bet });
  // If the server never answers (refused, or the connection dropped), stop gracefully.
  slot.giveUp = window.setTimeout(() => {
    if (!slot.spinning) return;
    for (let i = 0; i < 3; i++) {
      reelEl(i).parentElement!.className = 'reel';
      reelEl(i).src = symbolUrls[slot.shown[i]];
    }
    slotMsg("That spin didn't go through.");
    endSpin();
  }, 3000);
}

function slotResult(m: Extract<ServerMsg, { t: 'slotres' }>) {
  if (!slot.spinning) return;
  clearTimeout(slot.giveUp);
  const since = performance.now() - slot.t0;
  m.reels.forEach((sym, i) => {
    setTimeout(() => {
      const el = reelEl(i);
      el.parentElement!.className = 'reel land';
      el.src = symbolUrls[sym];
      slot.shown[i] = sym;
      sfx.pop();
      if (i === 2) {
        if (m.win > 0) {
          // light up the reels that made the win
          const [a, b, c] = m.reels;
          const lit = a === b && b === c ? [0, 1, 2] : m.reels.filter((s) => s === 0).length === 2 ? [0, 1, 2].filter((k) => m.reels[k] === 0) : [0, 1];
          for (const k of lit) reelEl(k).parentElement!.classList.add('hit');
          slotMsg(m.mult === 1 ? `Pair! $${m.win} back` : `WIN $${m.win}!`, true);
          if (m.mult >= 12) sfx.chime();
          else sfx.coin();
        } else slotMsg(['No luck.', 'So close.', 'Nothing.', 'Next one for sure.'][Math.floor(Math.random() * 4)]);
        endSpin();
      }
    }, Math.max(0, 650 + i * 450 - since));
  });
}

function drawPaytable() {
  const box = $('slot-pay');
  box.textContent = '';
  const img = (i: number) => `<img src="${symbolUrls[i]}" alt="${SLOT_SYMBOLS[i]}">`;
  for (let i = 5; i >= 0; i--) {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `${img(i)}${img(i)}${img(i)}<b>x${SLOT_TRIPLE[i]}</b>`;
    box.appendChild(row);
  }
  const two = document.createElement('div');
  two.className = 'row';
  two.innerHTML = `${img(0)}${img(0)}<span class="any">any 2</span><b>x2</b>`;
  box.appendChild(two);
  const pair = document.createElement('div');
  pair.className = 'row';
  pair.innerHTML = `<span class="any">pair on first two</span><b>x1</b>`;
  box.appendChild(pair);
}

// ============================================================== skill tree

function skillCard(def: SkillDef, net: Net): HTMLElement {
  const level = lvl(shared.skills, def.key);
  const max = def.costs.length;
  const blocker = buyBlocker(shared.skills, shared.money, def.key);
  const lockedByTree = !!def.requires && lvl(shared.skills, def.requires.key) < def.requires.level;
  const el = document.createElement('div');
  el.className = 'skill' + (lockedByTree ? ' locked' : '');
  el.dataset.key = def.key;

  const nm = document.createElement('div');
  nm.className = 'nm';
  const title = document.createElement('span');
  title.textContent = def.name;
  const pips = document.createElement('span');
  pips.className = 'lv';
  for (let i = 0; i < max; i++) {
    const pip = document.createElement('i');
    if (i < level) pip.className = 'on';
    pips.appendChild(pip);
  }
  nm.append(title, pips);

  const blurb = document.createElement('p');
  blurb.textContent = def.blurb;
  const fx = document.createElement('div');
  fx.className = 'fx';
  fx.textContent = level >= max ? def.effect(level) : `${def.effect(level)}  →  ${def.effect(level + 1)}`;

  const btn = document.createElement('button');
  btn.type = 'button';
  if (level >= max) {
    btn.textContent = 'Maxed';
    btn.disabled = true;
  } else if (lockedByTree) {
    btn.textContent = blocker ?? 'Locked';
    btn.disabled = true;
  } else {
    btn.textContent = `Buy $${def.costs[level]}`;
    btn.disabled = blocker !== null;
    btn.addEventListener('click', () => net.send({ t: 'buy', k: def.key }));
  }
  el.append(nm, blurb, fx, btn);
  return el;
}

let lastSkillTotal = 0;

function drawSkills(net: Net) {
  $('skills-money').textContent = '$' + shared.money.toLocaleString('en-US');
  const body = $('skills-body');
  const scroll = body.scrollTop;
  body.textContent = '';
  for (const branch of ['Scavenger', 'Thief', 'Athlete'] as const) {
    const col = document.createElement('div');
    col.className = 'branch';
    const h = document.createElement('h3');
    h.textContent = branch;
    col.appendChild(h);
    for (const def of SKILLS.filter((d) => d.branch === branch)) col.appendChild(skillCard(def, net));
    body.appendChild(col);
  }
  body.scrollTop = scroll;
}

// ==================================================================== init

export function initScreens(net: Net) {
  symbolUrls = SLOT_SYMBOLS.map((_, i) => drawSlotSymbol(i).toDataURL());
  drawPaytable();

  bus.on('net', (m: ServerMsg) => {
    if (m.t === 'check') openWheel(m, net);
    else if (m.t === 'pickres') wheelResult(m);
    else if (m.t === 'slotres') slotResult(m);
    else if (m.t === 'welcome') {
      // a reconnect: nothing half-finished survives it
      if (wheel) cancelAnimationFrame(wheel.raf);
      wheel = null;
      hide('wheel');
      if (slot.spinning) endSpin();
      lastSkillTotal = SKILLS.reduce((n, d) => n + lvl(m.skills, d.key), 0);
    }
  });

  bus.on('stats', () => {
    const total = SKILLS.reduce((n, d) => n + lvl(shared.skills, d.key), 0);
    if (total > lastSkillTotal) sfx.found();
    lastSkillTotal = total;
    if (shared.screen === 'skills') drawSkills(net);
  });

  // one action button drives whichever screen is open
  bus.on('screen-action', () => {
    if (shared.screen === 'wheel') stopWheel(net);
    else if (shared.screen === 'slots') spin(net);
  });
  bus.on('screen-escape', () => {
    if (shared.screen === 'slots' && !slot.spinning) hide('slots');
    else if (shared.screen === 'skills') hide('skills');
  });

  $('wheel').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    stopWheel(net);
  });
  bus.on('open-slots', (at: number) => openSlots(at));
  $('slot-spin').addEventListener('click', () => spin(net));
  $('slot-leave').addEventListener('click', () => !slot.spinning && hide('slots'));

  $('btn-skills').addEventListener('click', () => {
    if (shared.screen === 'skills') hide('skills');
    else if (!shared.screen && !shared.dialogOpen) {
      drawSkills(net);
      show('skills');
    }
  });
  $('skills-close').addEventListener('click', () => hide('skills'));
}
