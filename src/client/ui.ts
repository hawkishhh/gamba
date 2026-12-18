// Everything drawn with HTML on top of the game canvas: money, clock, chat,
// NPC dialog, menus and the phone controls.

import { bus, shared } from './bus';
import { stick } from './input';
import { isMuted, setMuted, sfx, unlockAudio } from './audio';
import type { Net } from './net';
import { BOTTLE_PRICE, DAY_LENGTH_MS } from '../shared/config';
import { HEAT_MAX, bottleCap } from '../shared/economy';
import type { ServerMsg } from '../shared/protocol';

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;

// ------------------------------------------------------------------ toasts

export function toast(text: string) {
  const box = $('toasts');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  box.appendChild(el);
  while (box.children.length > 3) box.firstElementChild!.remove();
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 320);
  }, 3200);
}

function banner(title: string, sub: string) {
  const el = $('banner');
  el.hidden = true;
  void el.offsetWidth; // restart the CSS animation
  el.textContent = title;
  const small = document.createElement('small');
  small.textContent = sub;
  el.appendChild(small);
  el.hidden = false;
  setTimeout(() => (el.hidden = true), 3300);
}

// --------------------------------------------------------------- money etc

let shownMoney = 0;
let moneyAnim = 0;

function setMoney(target: number, animate: boolean) {
  cancelAnimationFrame(moneyAnim);
  const el = $('money');
  if (!animate) {
    shownMoney = target;
    el.textContent = '$' + target.toLocaleString('en-US');
    return;
  }
  const from = shownMoney;
  const t0 = performance.now();
  const step = (now: number) => {
    const k = Math.min(1, (now - t0) / 600);
    shownMoney = Math.round(from + (target - from) * (1 - Math.pow(1 - k, 3)));
    el.textContent = '$' + shownMoney.toLocaleString('en-US');
    if (k < 1) moneyAnim = requestAnimationFrame(step);
  };
  moneyAnim = requestAnimationFrame(step);
  bump('pill-money');
}

function setBottles(n: number, animate: boolean) {
  $('bottles').textContent = `${n}/${bottleCap(shared.skills)}`;
  if (animate) bump('pill-bottles');
}

function setHeat(heat: number) {
  document.querySelectorAll('#pill-heat .pips i').forEach((el, i) => el.classList.toggle('on', i < heat));
  $('pill-heat').classList.toggle('max', heat >= HEAT_MAX);
}

function bump(id: string) {
  const el = $(id);
  el.classList.remove('bump');
  void el.offsetWidth;
  el.classList.add('bump');
}

// ------------------------------------------------------------------- clock

let day = 1;
let dayLen = DAY_LENGTH_MS;
let dayStartedAt = 0; // performance.now() value at which the current day began

function syncClock(d: number, elapsed: number) {
  day = d;
  shared.day = d;
  dayStartedAt = performance.now() - elapsed;
  drawClock();
}

function drawClock() {
  const frac = Math.max(0, Math.min(0.9999, (performance.now() - dayStartedAt) / dayLen));
  // A casino day runs from 6:00 AM round to 6:00 AM, shown in 10-minute steps.
  const mins = Math.floor((frac * 1440) / 10) * 10;
  const h24 = (6 + Math.floor(mins / 60)) % 24;
  const m = mins % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  $('day').textContent = `Day ${day}`;
  $('clock').textContent = `${h12}:${String(m).padStart(2, '0')} ${h24 < 12 ? 'AM' : 'PM'}`;
  $('daybar').style.width = `${(frac * 100).toFixed(1)}%`;
}

// -------------------------------------------------------------------- chat

function addChatLine(html: { name?: string; s: string; self?: boolean; system?: boolean }) {
  const log = $('chatlog');
  const el = document.createElement('div');
  el.className = 'chatline' + (html.self ? ' self' : '') + (html.system ? ' sys' : '');
  if (html.name) {
    const b = document.createElement('b');
    b.textContent = html.name + ' ';
    el.appendChild(b);
  }
  el.appendChild(document.createTextNode(html.s));
  log.appendChild(el);
  while (log.children.length > 30) log.firstElementChild!.remove();
  setTimeout(() => el.classList.add('old'), 9000);
}

// ------------------------------------------------------------------ dialog

interface Option {
  label: string;
  run?: () => void;
}

let dlgTimer = 0;
let dlgDone = false;
let dlgOptions: Option[] = [];
let dlgFull = '';

function openDialog(name: string, text: string, options: Option[], voice: number) {
  closeDialog();
  shared.dialogOpen = true;
  shared.locked = true;
  dlgOptions = options;
  dlgFull = text;
  dlgDone = false;
  $('dlg-name').textContent = name;
  const body = $('dlg-text');
  body.textContent = '';
  const opts = $('dlg-opts');
  opts.className = 'dlg-opts';
  opts.textContent = '';
  for (const o of options) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = o.label;
    b.addEventListener('click', () => choose(o));
    opts.appendChild(b);
  }
  $('dialog').hidden = false;
  refreshActionButton();

  // Type the line out a letter at a time, with a babble sound for every other letter.
  let i = 0;
  dlgTimer = window.setInterval(() => {
    i++;
    body.textContent = text.slice(0, i);
    if (i % 2 === 0) sfx.babble(text[i - 1], voice);
    if (i >= text.length) finishTyping();
  }, 32);
}

function finishTyping() {
  clearInterval(dlgTimer);
  $('dlg-text').textContent = dlgFull;
  dlgDone = true;
  $('dlg-opts').classList.add('ready');
}

function choose(o: Option) {
  if (!dlgDone) {
    finishTyping();
    return;
  }
  closeDialog();
  o.run?.();
}

function closeDialog() {
  clearInterval(dlgTimer);
  if (!shared.dialogOpen) return;
  shared.dialogOpen = false;
  shared.locked = !$('chatform').hidden;
  $('dialog').hidden = true;
  refreshActionButton();
}

function talkTo(key: string, net: Net) {
  if (key === 'gus') {
    const n = shared.bottles;
    if (n > 0) {
      const lines = [
        `Ooh, bottles! Two bucks apiece. That's $${n * BOTTLE_PRICE} for the lot.`,
        `Look at that haul. $${n * BOTTLE_PRICE}, cash in hand. Deal?`,
        `${n} bottle${n === 1 ? '' : 's'}? I'll give ya $${n * BOTTLE_PRICE}. Best price on the block.`,
      ];
      openDialog('Gus', lines[Math.floor(Math.random() * lines.length)], [
        { label: `Sell ${n} bottle${n === 1 ? '' : 's'}`, run: () => net.send({ t: 'act', k: 'sell' }) },
        { label: 'Not now' },
      ], 150);
    } else {
      openDialog('Gus', `Got any bottles? Dig through the trash cans around the casino. I pay $${BOTTLE_PRICE} each.`, [{ label: 'OK' }], 150);
    }
  } else if (key === 'bouncer') {
    openDialog('Bouncer', "High rollers only. Come back when your wallet's heavier.", [{ label: 'OK' }], 95);
  }
}

// ---------------------------------------------------------- touch controls

let targetLabel: string | null = null;

function refreshActionButton() {
  const btn = $<HTMLButtonElement>('btn-action');
  const screenLabel: Record<string, string | null> = { wheel: 'Grab!', slots: 'Spin', skills: null, table: shared.tableAction };
  const label = shared.dialogOpen ? 'OK' : shared.screen ? screenLabel[shared.screen] ?? null : targetLabel;
  btn.disabled = !label;
  btn.textContent = label ?? '\u00a0';
  btn.classList.toggle('pulse', !!label && !shared.dialogOpen);
  $('btn-chat').style.visibility = shared.dialogOpen ? 'hidden' : 'visible';

  const hint = $('hint');
  if (shared.dialogOpen || shared.screen) hint.textContent = '';
  else if (targetLabel) hint.innerHTML = `<kbd>E</kbd> ${targetLabel}`;
  else if (performance.now() < introHintUntil) hint.innerHTML = '<kbd>WASD</kbd> move &nbsp; <kbd>E</kbd> interact &nbsp; <kbd>Enter</kbd> chat';
  else hint.textContent = '';
}

let introHintUntil = 0;

function initJoystick() {
  const zone = $('stickzone');
  const base = $('stick');
  const knob = $('knob');
  const RADIUS = 44;
  const DEAD = 0.16;
  let pointer = -1;
  let ox = 0;
  let oy = 0;

  const release = () => {
    pointer = -1;
    stick.x = 0;
    stick.y = 0;
    base.classList.remove('live');
    base.style.left = base.style.top = base.style.bottom = '';
    knob.style.transform = '';
  };

  zone.addEventListener('pointerdown', (e) => {
    if (pointer !== -1) return;
    unlockAudio();
    pointer = e.pointerId;
    zone.setPointerCapture(e.pointerId);
    const rect = zone.getBoundingClientRect();
    ox = e.clientX;
    oy = e.clientY;
    // The stick appears wherever the thumb lands.
    base.classList.add('live');
    base.style.left = `${ox - rect.left - 52}px`;
    base.style.top = `${oy - rect.top - 52}px`;
    base.style.bottom = 'auto';
    e.preventDefault();
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointer) return;
    let dx = e.clientX - ox;
    let dy = e.clientY - oy;
    const len = Math.hypot(dx, dy);
    if (len > RADIUS) {
      dx = (dx / len) * RADIUS;
      dy = (dy / len) * RADIUS;
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    // Past the dead zone you walk at full speed in the direction of the thumb.
    if (len < RADIUS * DEAD) {
      stick.x = 0;
      stick.y = 0;
    } else {
      stick.x = (e.clientX - ox) / len;
      stick.y = (e.clientY - oy) / len;
    }
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId === pointer) release();
  };
  zone.addEventListener('pointerup', end);
  zone.addEventListener('pointercancel', end);
  zone.addEventListener('lostpointercapture', end);
  window.addEventListener('blur', release);
}

// -------------------------------------------------------------------- init

export function initUI(net: Net, onLogout: () => void) {
  introHintUntil = performance.now() + 15000;
  setTimeout(refreshActionButton, 15100);

  // --- messages from the server that the interface cares about ---
  net.onMessage = (m: ServerMsg) => {
    bus.emit('net', m);
    if (m.t === 'welcome') {
      shared.money = m.money;
      shared.bottles = m.bottles;
      shared.skills = m.skills;
      shared.heat = m.heat;
      shared.holdStats = false;
      setHeat(m.heat);
      shared.name = m.name;
      setMoney(m.money, false);
      setBottles(m.bottles, false);
      dayLen = m.dayLen || DAY_LENGTH_MS;
      syncClock(m.day, m.dayElapsed);
      $('m-who').textContent = `Signed in as ${m.name}`;
    } else if (m.t === 'day') {
      syncClock(m.day, m.dayElapsed);
      sfx.chime();
      banner(`Day ${m.day}`, 'The casino has reset');
    }
  };
  setInterval(drawClock, 500);

  let lastBottles = -1;
  const applyStats = () => {
    if (shared.holdStats) return; // a slot machine is mid-spin; it will flush us when the reels stop
    if (shared.money !== shownMoney) setMoney(shared.money, true);
    setBottles(shared.bottles, shared.bottles !== lastBottles);
    lastBottles = shared.bottles;
    setHeat(shared.heat);
  };
  bus.on('stats', applyStats);
  bus.on('stats-flush', applyStats);
  bus.on('ui-changed', refreshActionButton);

  // giving money to another player reuses the dialog box
  bus.on('give', (who: { id: number; name: string }) => {
    const amounts = [1, 5, 25, 100].filter((a) => a <= shared.money);
    if (!amounts.length) {
      openDialog('Give money', `You have nothing to give ${who.name}.`, [{ label: 'OK' }], 0);
      return;
    }
    openDialog('Give money', `Give ${who.name} some money? You have $${shared.money.toLocaleString('en-US')}.`, [
      ...amounts.map((a) => ({ label: `$${a}`, run: () => net.send({ t: 'gift', to: who.id, amount: a }) })),
      { label: 'Cancel' },
    ], 0);
  });
  bus.on('toast', (s: string) => toast(s));
  bus.on('chatline', addChatLine);
  bus.on('target', (label: string | null) => {
    targetLabel = label;
    refreshActionButton();
  });
  bus.on('talk', (key: string) => talkTo(key, net));

  // --- action / escape while a dialog is open ---
  // One place decides who gets an action press: an open dialog, or the world.
  bus.on('action', () => {
    if (shared.dialogOpen) {
      if (dlgOptions.length) choose(dlgOptions[0]);
    } else if (shared.screen) bus.emit('screen-action');
    else bus.emit('world-action');
  });
  bus.on('escape', () => {
    if (shared.dialogOpen) {
      if (dlgDone) closeDialog();
      else finishTyping();
    } else if (shared.screen) bus.emit('screen-escape');
    else closeChat();
    $('panel-menu').hidden = true;
    $('panel-players').hidden = true;
  });

  // --- ping + player list ---
  setInterval(() => {
    const el = $('pill-ping');
    const p = net.ping;
    $('ping').textContent = net.status !== 'online' || p < 0 ? '--' : `${p}ms`;
    el.classList.toggle('ok', net.status === 'online' && p >= 0 && p < 120);
    el.classList.toggle('bad', net.status !== 'online' || p >= 300);
  }, 1000);

  let names: string[] = [];
  bus.on('players', (list: string[]) => {
    names = list;
    $('online').textContent = String(list.length);
    drawPlayers();
  });
  const drawPlayers = () => {
    const panel = $('panel-players');
    panel.textContent = '';
    names.forEach((n, i) => {
      const row = document.createElement('div');
      row.className = 'who' + (i === 0 ? ' me' : '');
      row.textContent = i === 0 ? `${n} (you)` : n;
      panel.appendChild(row);
    });
  };
  $('btn-players').addEventListener('click', () => {
    $('panel-menu').hidden = true;
    $('panel-players').hidden = !$('panel-players').hidden;
  });

  // --- menu ---
  const soundBtn = $('m-sound');
  const drawSound = () => (soundBtn.textContent = `Sound: ${isMuted() ? 'off' : 'on'}`);
  drawSound();
  $('btn-menu').addEventListener('click', () => {
    $('panel-players').hidden = true;
    $('panel-menu').hidden = !$('panel-menu').hidden;
  });
  soundBtn.addEventListener('click', () => {
    setMuted(!isMuted());
    unlockAudio();
    drawSound();
    if (!isMuted()) sfx.pop();
  });
  const fullBtn = $('m-full');
  if (!document.documentElement.requestFullscreen) fullBtn.hidden = true;
  fullBtn.addEventListener('click', () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => toast("Full screen isn't available in this browser."));
    $('panel-menu').hidden = true;
  });
  $('m-logout').addEventListener('click', onLogout);

  // --- chat ---
  const form = $<HTMLFormElement>('chatform');
  const input = $<HTMLInputElement>('chatinput');
  const openChat = () => {
    if (shared.dialogOpen) return;
    form.hidden = false;
    $('hud').classList.add('chatting');
    shared.locked = true;
    input.focus();
  };
  function closeChatInner() {
    if (form.hidden) return;
    form.hidden = true;
    $('hud').classList.remove('chatting');
    input.value = '';
    input.blur();
    shared.locked = shared.dialogOpen;
  }
  closeChat = closeChatInner;
  bus.on('chat-open', openChat);
  $('btn-chat').addEventListener('click', () => (form.hidden ? openChat() : closeChatInner()));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const s = input.value.trim();
    if (s) net.send({ t: 'chat', s });
    closeChatInner();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeChatInner();
    e.stopPropagation();
  });

  // --- touch ---
  initJoystick();
  $('btn-action').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    unlockAudio();
    bus.emit('action');
  });

  refreshActionButton();
}

let closeChat: () => void = () => {};
