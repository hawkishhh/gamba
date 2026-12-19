import '@fontsource/pixelify-sans/latin-400.css';
import '@fontsource/pixelify-sans/latin-700.css';
import './style.css';
// Pixelify's digits are hard to tell apart (5 looks like S), so numbers use VT323 instead.
import digitsFontUrl from '@fontsource/vt323/files/vt323-latin-400-normal.woff2?url';

import { bus } from './bus';
import { initKeyboard } from './input';
import { unlockAudio } from './audio';
import { Net, authRequest, serverStatus } from './net';
import { initUI } from './ui';
import { initScreens } from './screens';
import { initTables } from './tables';
import { initWaiter } from './waiter';
import './tables.css';
import { session, startGame } from './game/scene';
import { PIN_RE, USERNAME_RE } from '../shared/config';

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;

const store = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string | null) {
    try {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch {
      /* private browsing: the session just won't be remembered */
    }
  },
};

const net = new Net();
session.net = net;
let token = store.get('gamba_token') ?? '';
let gameStarted = false;

// ------------------------------------------------------------ touch setup

function markTouch() {
  document.body.classList.add('touch');
}
if (matchMedia('(pointer: coarse)').matches) markTouch();
window.addEventListener('touchstart', markTouch, { once: true, passive: true });
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('gesturestart', (e) => e.preventDefault());

// --------------------------------------------------------------- sign in

let mode: 'login' | 'register' = 'login';

function setMode(m: 'login' | 'register') {
  mode = m;
  document.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  $('auth-hint').textContent = m === 'register' ? "Pick a name and any 4 digits. Don't reuse a PIN from your bank card or phone." : '';
  $('auth-go').textContent = m === 'register' ? 'Create & enter' : 'Enter the casino';
  $('auth-error').textContent = '';
}

function showLogin(message = '') {
  $('login').hidden = false;
  $('hud').hidden = true;
  $('netdown').hidden = true;
  $('auth-error').textContent = message;
  const go = $<HTMLButtonElement>('auth-go');
  go.disabled = false;
  setMode(mode);
  $('auth-error').textContent = message;
  $<HTMLInputElement>('f-user').value = store.get('gamba_name') ?? '';
  void serverStatus().then((s) => {
    $('server-status').textContent = s ? `${s.players}/${s.max} in the casino right now` : "Can't reach the server";
  });
}

function initLogin() {
  document.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode as 'login' | 'register')));
  const pin = $<HTMLInputElement>('f-pin');
  pin.addEventListener('input', () => (pin.value = pin.value.replace(/\D/g, '').slice(0, 4)));

  $<HTMLFormElement>('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    unlockAudio();
    const user = $<HTMLInputElement>('f-user').value.trim();
    const err = $('auth-error');
    if (!USERNAME_RE.test(user)) {
      err.textContent = 'Username: 3-12 letters, numbers or underscores.';
      return;
    }
    if (!PIN_RE.test(pin.value)) {
      err.textContent = 'PIN: exactly 4 digits.';
      return;
    }
    const go = $<HTMLButtonElement>('auth-go');
    go.disabled = true;
    go.textContent = 'Opening the doors…';
    err.textContent = '';
    const res = await authRequest(mode, user, pin.value);
    pin.value = '';
    if (!res.ok || !res.token) {
      go.disabled = false;
      setMode(mode);
      err.textContent = res.error ?? 'Something went wrong.';
      return;
    }
    token = res.token;
    store.set('gamba_token', token);
    store.set('gamba_name', res.name ?? user);
    net.connect(token);
  });
}

function logout() {
  store.set('gamba_token', null);
  net.close();
  location.reload();
}

// ------------------------------------------------------------ connection

function initNet() {
  net.onStatus = (s) => {
    const overlay = $('netdown');
    if (s === 'online') {
      overlay.hidden = true;
    } else if (s === 'reconnecting' && gameStarted) {
      $('netdown-text').textContent = 'Connection lost. Reconnecting…';
      $('netdown-btn').hidden = true;
      overlay.hidden = false;
    } else if (s === 'reconnecting' && !gameStarted && $('login').hidden === false) {
      $('auth-error').textContent = "Can't reach the casino server. Retrying…";
    }
  };

  net.onKick = (why) => {
    if (/sign in again/i.test(why)) {
      // Our saved session is no good any more.
      token = '';
      store.set('gamba_token', null);
      if (gameStarted) location.reload();
      else showLogin('Your session expired. Please sign in again.');
      return;
    }
    if (!gameStarted) {
      showLogin(why);
      return;
    }
    $('netdown-text').textContent = why;
    $('netdown-btn').hidden = false;
    $('netdown').hidden = false;
  };
  $('netdown-btn').addEventListener('click', () => {
    $('netdown-text').textContent = 'Reconnecting…';
    $('netdown-btn').hidden = true;
    net.connect(token);
  });

  // initUI already installed its handler; wrap it so the first welcome also boots the game.
  const uiHandler = net.onMessage;
  net.onMessage = (m) => {
    uiHandler(m);
    if (m.t === 'welcome' && !gameStarted) {
      gameStarted = true;
      session.welcome = m;
      $('login').hidden = true;
      $('hud').hidden = false;
      startGame('game');
    }
  };
}

// ------------------------------------------------------------------ boot

async function boot() {
  initKeyboard();
  initLogin();
  initUI(net, logout);
  initScreens(net);
  initTables(net); initWaiter(net);
  initNet();
  window.addEventListener('pointerdown', unlockAudio, { passive: true });
  window.addEventListener('keydown', unlockAudio);

  // Canvas text needs the font loaded before the first draw.
  try {
    // A font that only covers 0-9, placed first in every font list, scaled up to match the letters.
    const digits = new FontFace('Gamba Digits', `url(${digitsFontUrl})`, { unicodeRange: 'U+30-39', sizeAdjust: '128%' } as FontFaceDescriptors);
    document.fonts.add(digits);
    await Promise.race([
      Promise.all([digits.load(), document.fonts.load('16px "Pixelify Sans"'), document.fonts.load('bold 16px "Pixelify Sans"')]),
      new Promise((r) => setTimeout(r, 2500)),
    ]);
  } catch {
    /* fall back to the system font */
  }

  if (token) {
    $('auth-go').textContent = 'Opening the doors…';
    $<HTMLButtonElement>('auth-go').disabled = true;
    $('server-status').textContent = 'Signing you back in…';
    net.connect(token);
  } else {
    showLogin();
  }
  bus.emit('boot');
}

void boot();
