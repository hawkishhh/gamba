// Blackjack and poker screens.

import { BJ_CHIPS, POKER_BUYIN, POKER_MIN_BUYIN } from '../../shared/games';
import { shared } from '../bus';
import { sfx } from '../audio';
import { Countdown, cardHTML, chipRow, esc, h, money, q, type GameCtx, type GameUI } from './kit';

// =============================================================== blackjack

const RES_TEXT: Record<string, string> = { win: 'Win', lose: 'Lose', push: 'Push', bj: 'Blackjack!', bust: 'Bust' };

export function blackjack(): GameUI {
  let ctx: GameCtx;
  let s: any = null;
  let last = '';
  /** how many cards of each hand have already been shown, so only new ones animate in */
  let seen: Record<string, number> = {};
  let holeShown = false;
  const chips = chipRow(BJ_CHIPS, 10);
  const cd = new Countdown();

  const handHTML = (key: string, cards: number[], order: { n: number }) => {
    const had = seen[key] ?? 0;
    seen[key] = cards.length;
    return cards.map((c, i) => cardHTML(c, i >= had ? 'deal' : '', i >= had ? order.n++ * 140 : 0)).join('');
  };

  const drawFoot = () => {
    const foot = q(ctx.foot, '.bjfoot');
    const seated = s.mySeat >= 0;
    const me = seated ? s.seats[s.mySeat] : null;
    let html = '';
    let action: string | null = null;
    if (s.phase === 'bet') {
      html = `<span class="slot-chips"></span><span class="tmsg">${seated ? `Your bet: <b>${money(me.bet)}</b>${me.bet ? '' : ' · tap a chip amount, then Bet'}` : 'Sit down, or tap a player to bet behind them'}</span><span class="bf-right">${seated ? '<button class="primary small" data-a="bet">Bet</button><button class="plain" data-a="clear">Clear</button><button class="plain" data-a="unsit">Stand up</button>' : '<button class="primary small" data-a="sit">Sit down</button><button class="plain" data-a="clear">Clear</button>'}</span>`;
      if (seated) action = 'Bet';
    } else if (s.can) {
      html = `<span class="tmsg good">Your turn</span><span class="bf-right"><button class="primary small" data-a="hit">Hit <kbd>H</kbd></button><button class="primary small alt" data-a="stand">Stand <kbd>S</kbd></button>${s.can.double ? '<button class="plain" data-a="double">Double <kbd>D</kbd></button>' : ''}${s.can.split ? '<button class="plain" data-a="split">Split <kbd>P</kbd></button>' : ''}</span>`;
    } else {
      let text = '';
      if (s.phase === 'deal') text = 'Dealing…';
      else if (s.phase === 'play' && s.turn) text = `${s.seats[s.turn.s].name} is playing…`;
      else if (s.phase === 'dealer') text = "Dealer's turn";
      else if (s.phase === 'pay') text = s.won === null ? `Dealer has ${s.dealerTotal > 21 ? 'bust' : s.dealerTotal}` : s.won > 0 ? `You won ${money(s.won)}` : s.won < 0 ? `You lost ${money(-s.won)}` : 'Push: bet returned';
      html = `<span class="tmsg ${s.phase === 'pay' && s.won > 0 ? 'good' : s.phase === 'pay' && s.won < 0 ? 'bad' : ''}">${text}</span>`;
    }
    foot.innerHTML = html;
    const slot = foot.querySelector('.slot-chips');
    if (slot) slot.replaceWith(chips.el);
    ctx.setAction(action);
  };

  const act = (a: string) => {
    if (a === 'bet') ctx.send('bet', { amt: chips.value() });
    else ctx.send(a);
    if (a === 'hit' || a === 'double' || a === 'split') sfx.pop();
  };

  return {
    mount(c) {
      ctx = c;
      ctx.body.appendChild(h('<div class="bj"><div class="bj-dealer"><span class="lbl">Dealer</span><span class="hand" id="bjd"></span><span class="tot" id="bjdt"></span></div><div class="bj-seats"></div></div>'));
      ctx.foot.append(cd.el, h('<div class="betfoot bjfoot"></div>'));
      ctx.foot.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
        if (b) act(b.dataset.a!);
      });
      q(ctx.body, '.bj-seats').addEventListener('click', (e) => {
        const seat = (e.target as HTMLElement).closest<HTMLElement>('.seat');
        if (!seat || !s) return;
        const i = Number(seat.dataset.i);
        if (!s.seats[i]) {
          if (s.mySeat < 0) ctx.send('sit', { seat: i });
        } else if (i !== s.mySeat && s.phase === 'bet') {
          sfx.pop();
          ctx.send('behind', { seat: i, amt: chips.value() });
        }
      });
    },
    update(state) {
      s = state;
      if (s.phase === 'bet' && last !== 'bet') {
        seen = {};
        holeShown = false;
      }
      const order = { n: 0 };
      // dealer
      const hole = s.dealer.length > 1 && s.dealer[1] >= 0;
      const justRevealed = hole && !holeShown && last !== '' && last !== 'bet';
      const hadDealer = seen['d'] ?? 0;
      seen['d'] = s.dealer.length;
      // the face-down card flips over; later dealer cards slide in one at a time
      q(ctx.body, '#bjd').innerHTML = (s.dealer as number[]).map((c, i) => cardHTML(c, i === 1 && justRevealed ? 'flip' : i >= hadDealer ? 'deal' : '', i >= hadDealer ? order.n++ * 140 : 0)).join('');
      holeShown = hole;
      q(ctx.body, '#bjdt').textContent = s.dealerTotal === null ? '' : s.dealerTotal > 21 ? 'Bust' : String(s.dealerTotal);
      // seats
      const seats = q(ctx.body, '.bj-seats');
      seats.innerHTML = (s.seats as any[])
        .map((seat, i) => {
          if (!seat) return `<div class="seat empty" data-i="${i}">${s.mySeat < 0 ? '<span class="sit">Sit here</span>' : '<span class="sit dim">Empty</span>'}</div>`;
          const turn = s.turn && s.turn.s === i;
          const hands = seat.hands
            .map((hd: any, hi: number) => {
              const active = turn && s.turn.h === hi;
              const res = hd.res ? `<span class="res ${hd.res}">${RES_TEXT[hd.res]}${hd.res === 'bj' || hd.res === 'bust' ? '' : ' ' + hd.total}</span>` : '';
              return `<div class="hand ${active ? 'act' : ''}"><span class="cards">${handHTML(`${i}:${hi}:${seat.hands.length}`, hd.cards, order)}</span>${res || `<span class="tot">${hd.total > 21 ? 'Bust' : (hd.soft && hd.total < 21 ? `${hd.total - 10}/` : '') + hd.total}</span>`}<span class="hbet">${money(hd.bet)}</span></div>`;
            })
            .join('');
          const behind = seat.behind ? `<span class="behind">+${money(seat.behind)} behind${seat.myBehind ? ` (${money(seat.myBehind)} yours)` : ''}</span>` : '';
          return `<div class="seat ${seat.me ? 'me' : ''} ${turn ? 'turn' : ''} ${seat.npc ? 'npc' : ''}" data-i="${i}"><div class="hands">${hands}</div>${!seat.hands.length && seat.bet ? `<span class="pending">${money(seat.bet)}</span>` : ''}<span class="sname">${esc(seat.name)}${seat.me ? ' (you)' : ''}</span>${behind}</div>`;
        })
        .join('');
      cd.set(s.left, s.phase === 'bet' ? 12000 : 20000);
      if (s.phase === 'pay' && last !== 'pay') s.won > 0 ? sfx.coin() : sfx.pop();
      if (s.can && !(last === 'play' && shared.screen)) sfx.pop();
      drawFoot();
      last = s.phase;
    },
    action() {
      if (s?.phase === 'bet' && s.mySeat >= 0) act('bet');
    },
    key(code) {
      if (!s?.can) return;
      if (code === 'KeyH') act('hit');
      else if (code === 'KeyS') act('stand');
      else if (code === 'KeyD' && s.can.double) act('double');
      else if (code === 'KeyP' && s.can.split) act('split');
    },
  };
}

// =================================================================== poker

export function poker(): GameUI {
  let ctx: GameCtx;
  let s: any = null;
  let raiseTo = 0;
  let seenBoard = 0;
  /** the hand number whose hole cards have been dealt on screen / whose result has been announced */
  let shownHand = -1;
  let announced = -1;
  let lastActKey = '';
  const cd = new Countdown();

  const seatHTML = (i: number) => {
    const seat = s.seats[i];
    if (!seat) return `<div class="pseat empty" data-i="${i}"><span class="dim">Empty</span></div>`;
    const turn = s.turn === i;
    const newHand = s.hand !== shownHand;
    const cards = (seat.cards as number[]).map((c, k) => cardHTML(c, newHand ? 'deal' : '', newHand ? k * 120 + i * 60 : 0)).join('');
    const status = seat.allin ? 'All in' : seat.last;
    return `<div class="pseat ${seat.me ? 'me' : ''} ${turn ? 'turn' : ''} ${seat.folded || !seat.inHand ? 'out' : ''}" data-i="${i}"><span class="pc">${cards}</span><span class="pn">${esc(seat.name)}${s.button === i ? '<i class="dbtn">D</i>' : ''}</span><span class="ps">${money(seat.stack)}</span><span class="pl">${esc(status)}</span>${seat.bet ? `<span class="pbet">${money(seat.bet)}</span>` : ''}</div>`;
  };

  const drawFoot = () => {
    const foot = q(ctx.foot, '.pkfoot');
    const me = s.mySeat >= 0 ? s.seats[s.mySeat] : null;
    let html = '';
    let action: string | null = null;
    if (!me) {
      const can = s.wallet >= POKER_MIN_BUYIN;
      html = `<span class="tmsg">Blinds $1/$2. ${can ? `Sit down with ${money(Math.min(POKER_BUYIN, s.wallet))} from your wallet` : `You need ${money(POKER_MIN_BUYIN)} to sit down`}</span><span class="bf-right"><button class="primary small" data-a="sit" ${can ? '' : 'disabled'}>Sit down</button></span>`;
    } else if (s.act) {
      const a = s.act;
      raiseTo = Math.max(a.minTo, Math.min(a.maxTo, raiseTo || a.minTo));
      const call = a.owe > 0 ? `<button class="primary small" data-a="call">Call ${money(a.owe)} <kbd>C</kbd></button>` : '<button class="primary small" data-a="check">Check <kbd>C</kbd></button>';
      const presets = a.canRaise
        ? `<span class="presets">${[['Min', a.minTo], ['½ pot', a.owe + Math.round(s.pot / 2) + (me.bet ?? 0)], ['Pot', a.owe + s.pot + (me.bet ?? 0)], ['All in', a.maxTo]]
            .map(([label, v]) => `<button class="plain tiny ${Math.max(a.minTo, Math.min(a.maxTo, v as number)) === raiseTo ? 'on' : ''}" data-raise="${Math.max(a.minTo, Math.min(a.maxTo, v as number))}">${label}</button>`)
            .join('')}</span><button class="primary small alt" data-a="raise">${a.owe > 0 || me.bet ? 'Raise to' : 'Bet'} ${money(raiseTo)} <kbd>R</kbd></button>`
        : '';
      html = `<span class="bf-left"><button class="plain" data-a="fold">Fold <kbd>F</kbd></button>${call}</span><span class="bf-right">${presets}</span>`;
      action = a.owe > 0 ? 'Call' : 'Check';
    } else {
      const waiting = s.turn >= 0 && s.seats[s.turn] ? `Waiting for ${esc(s.seats[s.turn].name)}…` : s.phase === 'wait' ? 'Next hand starting…' : '';
      const mine = s.my?.hand ? `You have: <b>${s.my.hand}</b> · ` : '';
      const between = s.phase === 'wait' || s.phase === 'show' || !me.inHand || me.folded;
      const topUp = between && me.stack < POKER_BUYIN && s.wallet > 0 ? `<button class="plain" data-a="rebuy">Top up to ${money(Math.min(POKER_BUYIN, me.stack + s.wallet))}</button>` : '';
      html = `<span class="tmsg">${mine}${waiting}</span><span class="bf-right">${topUp}<button class="plain" data-a="unsit">Cash out ${money(me.stack)}</button></span>`;
    }
    foot.innerHTML = html;
    ctx.setAction(action);
  };

  const act = (a: string) => {
    if (a === 'raise') ctx.send('raise', { to: raiseTo });
    else ctx.send(a);
    sfx.pop();
  };

  return {
    mount(c) {
      ctx = c;
      ctx.body.appendChild(h('<div class="pk"><div class="pk-row" id="pkt"></div><div class="pk-mid"><span class="board"></span><span class="pot"></span><span class="pk-msg"></span></div><div class="pk-row" id="pkb"></div></div>'));
      ctx.foot.append(cd.el, h('<div class="betfoot pkfoot"></div>'));
      ctx.foot.addEventListener('click', (e) => {
        const t = e.target as HTMLElement;
        const r = t.closest<HTMLElement>('[data-raise]');
        if (r) {
          raiseTo = Number(r.dataset.raise);
          drawFoot();
          return;
        }
        const b = t.closest<HTMLElement>('[data-a]');
        if (b) act(b.dataset.a!);
      });
    },
    update(state) {
      s = state;
      q(ctx.body, '#pkt').innerHTML = [0, 1, 2].map(seatHTML).join('');
      q(ctx.body, '#pkb').innerHTML = [5, 4, 3].map(seatHTML).join('');
      if (s.phase !== 'wait') shownHand = s.hand;
      if (s.board.length < seenBoard) seenBoard = 0;
      q(ctx.body, '.board').innerHTML = (s.board as number[]).map((c, i) => cardHTML(c, i >= seenBoard ? 'deal' : '', i >= seenBoard ? (i - seenBoard) * 150 : 0)).join('');
      if (s.board.length > seenBoard) sfx.pop();
      seenBoard = s.board.length;
      q(ctx.body, '.pot').textContent = s.pot ? `Pot ${money(s.pot)}` : '';
      const w = s.winners as { name: string; amt: number; hand: string }[];
      q(ctx.body, '.pk-msg').textContent = w.length ? w.map((x) => `${x.name} wins ${money(x.amt)}${x.hand ? ` with ${x.hand}` : ''}`).join(' · ') : '';
      if (w.length && announced !== s.hand) {
        announced = s.hand;
        w.some((x) => s.mySeat >= 0 && x.name === s.seats[s.mySeat]?.name) ? sfx.coin() : sfx.pop();
      }
      cd.set(s.left, 25000);
      // a chime when it becomes your turn, and the raise amount starts again from the minimum
      const actKey = s.act ? `${s.hand}:${s.phase}:${s.act.owe}:${s.act.minTo}` : '';
      if (actKey && actKey !== lastActKey) {
        raiseTo = 0;
        sfx.found();
      }
      lastActKey = actKey;
      drawFoot();
    },
    action() {
      if (s?.act) act(s.act.owe > 0 ? 'call' : 'check');
    },
    key(code) {
      if (!s?.act) return;
      if (code === 'KeyF') act('fold');
      else if (code === 'KeyC') act(s.act.owe > 0 ? 'call' : 'check');
      else if (code === 'KeyR' && s.act.canRaise) act('raise');
    },
  };
}
