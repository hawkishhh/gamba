// The screen that opens when you walk up to a table: a common frame (title,
// your balance, leave button) around whichever game it is.

import { bus, shared } from './bus';
import { sfx } from './audio';
import type { Net } from './net';
import { GAME_NAMES, type GameKind } from '../shared/games';
import type { ServerMsg } from '../shared/protocol';
import type { GameUI } from './games/kit';
import { prizeWheel, roulette } from './games/spin';
import { armWrestling, craps, plinko, races } from './games/more';
import { blackjack, poker } from './games/cards';

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;

const MAKERS: Record<GameKind, () => GameUI> = { roulette, wheel: prizeWheel, race: races, arm: armWrestling, craps, plinko, blackjack, poker };
const NOTES: Partial<Record<GameKind, string>> = {
  roulette: 'Up to $100 a bet',
  wheel: 'Up to $100 a bet',
  race: 'Up to $100 a horse',
  blackjack: '$5-$100 · pays 3 to 2',
  poker: "Hold'em · $1/$2",
  craps: 'Up to $100 a bet',
  plinko: 'Drop a ball',
  arm: 'Bet on a bout, or challenge a friend',
};

let ui: GameUI | null = null;
let openKey = '';

function setBalance() {
  if (!shared.holdStats) $('tbl-bal').textContent = '$' + shared.money.toLocaleString('en-US');
}

function close() {
  if (!ui) return;
  ui.unmount?.();
  ui = null;
  openKey = '';
  $('tablescreen').hidden = true;
  $('tbl-body').textContent = '';
  $('tbl-foot').textContent = '';
  shared.tableAction = null;
  if (shared.screen === 'table') shared.screen = null;
  bus.emit('ui-changed');
}

export function initTables(net: Net) {
  const leave = () => {
    if (!ui) return;
    net.send({ t: 'tleave' });
    close();
  };

  bus.on('open-table', (k: number) => {
    if (!shared.screen && !shared.dialogOpen) net.send({ t: 'tjoin', k });
  });

  bus.on('net', (m: ServerMsg) => {
    if (m.t === 'table') {
      if (openKey !== m.k) {
        close();
        ui = MAKERS[m.game]();
        openKey = m.k;
        const tbl = $('tbl');
        tbl.className = 'tbl g-' + m.game;
        $('tbl-title').textContent = GAME_NAMES[m.game];
        $('tbl-note').textContent = NOTES[m.game] ?? '';
        shared.screen = 'table';
        $('tablescreen').hidden = false;
        ui.mount({
          body: $('tbl-body'),
          foot: $('tbl-foot'),
          send: (a, extra = {}) => net.send({ t: 'g', a, ...extra }),
          setAction: (label) => {
            if (shared.tableAction === label) return;
            shared.tableAction = label;
            bus.emit('ui-changed');
          },
        });
        setBalance();
        sfx.pop();
        bus.emit('ui-changed');
      }
      const s = m.s as { solo?: boolean; quick?: boolean };
      // the pace switch only exists for games with NPC turns, and only while you're alone
      const quick = $('tbl-quick');
      quick.hidden = !(s.solo && typeof s.quick === 'boolean');
      quick.textContent = s.quick ? 'Pace: quick' : 'Pace: normal';
      ui!.update(m.s);
    } else if (m.t === 'tev') ui?.ev?.(m.e);
    else if (m.t === 'welcome') close(); // reconnected: the server no longer has us at a table
  });

  bus.on('stats', setBalance);
  bus.on('stats-flush', setBalance);
  bus.on('screen-action', () => {
    if (shared.screen === 'table') ui?.action?.();
  });
  bus.on('screen-escape', () => {
    if (shared.screen === 'table') leave();
  });
  window.addEventListener('keydown', (e) => {
    if (shared.screen !== 'table' || e.repeat) return;
    const el = document.activeElement;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return;
    ui?.key?.(e.code);
  });
  $('tbl-leave').addEventListener('click', leave);
  $('tbl-quick').addEventListener('click', () => net.send({ t: 'g', a: 'quick' }));
}
