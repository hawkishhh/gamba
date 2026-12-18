// Horse races, arm wrestling, craps and plinko.

import { ARM_STAKES, CHIPS, PLINKO_BETS, PLINKO_MULT, PLINKO_ROWS } from '../../shared/games';
import { bus, shared } from '../bus';
import { sfx } from '../audio';
import { HORSE_SILKS, drawHorse } from '../game/art';
import { Countdown, betFoot, esc, h, money, q, setSpotChips, wonText, type GameCtx, type GameUI } from './kit';

const CHIPS_HTML = '<i class="chip mine" hidden></i><i class="chip oth" hidden></i>';
const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th', '6th'];

// ============================================================= horse races

export function races(): GameUI {
  let ctx: GameCtx;
  let foot: ReturnType<typeof betFoot>;
  let last = '';
  let raf = 0;
  let raceNo = -1;
  let frames: string[][] = [];

  const stop = () => cancelAnimationFrame(raf);
  const place = (i: number, frac: number) => {
    const img = q<HTMLImageElement>(ctx.body, `.lane[data-i="${i}"] .horse`);
    img.style.left = `${frac * 88}%`;
  };

  return {
    mount(c) {
      ctx = c;
      frames = [0, 1, 2, 3, 4, 5].map((i) => [drawHorse(i, 0).toDataURL(), drawHorse(i, 1).toDataURL()]);
      const root = h('<div class="race"><div class="lanes"></div><div class="feed"></div></div>');
      const lanes = q(root, '.lanes');
      for (let i = 0; i < 6; i++)
        lanes.appendChild(
          h(`<div class="lane" data-i="${i}"><button type="button" class="hbet" data-spot="h${i}"><b style="background:${HORSE_SILKS[i]}">${i + 1}</b><span class="hn"></span><span class="ho"></span>${CHIPS_HTML}</button><div class="track"><img class="horse" src="${frames[i][0]}" alt=""><span class="place"></span></div></div>`),
        );
      lanes.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('[data-spot]');
        if (!b) return;
        sfx.pop();
        ctx.send('bet', { spot: b.dataset.spot, amt: foot.chip() });
      });
      ctx.body.appendChild(root);
      foot = betFoot(ctx, CHIPS, 'Start');
    },
    update(s) {
      const body = ctx.body;
      setSpotChips(body, s);
      if (s.raceNo !== raceNo) {
        raceNo = s.raceNo;
        (s.horses as { name: string; odds: number }[]).forEach((hs, i) => {
          q(body, `.lane[data-i="${i}"] .hn`).textContent = hs.name;
          q(body, `.lane[data-i="${i}"] .ho`).textContent = `x${hs.odds}`;
        });
      }
      body.querySelectorAll('.place').forEach((p) => (p.textContent = ''));
      body.querySelectorAll('.lane').forEach((l) => l.classList.remove('won'));
      if (s.phase === 'bet') {
        stop();
        for (let i = 0; i < 6; i++) place(i, 0);
      } else if (s.phase === 'run' && last !== 'run') {
        const run = s.result.run as { t: number; k: number; w: number }[];
        const t0 = performance.now() - s.ran;
        sfx.chime();
        stop();
        const step = () => {
          const t = (performance.now() - t0) / 1000;
          run.forEach((hs, i) => {
            const f = Math.min(1, t / hs.t);
            // each horse has its own rhythm, but always crosses the line exactly on its time
            place(i, f ** hs.k + 0.12 * Math.sin(hs.w + f * 9) * f * (1 - f));
            const img = q<HTMLImageElement>(body, `.lane[data-i="${i}"] .horse`);
            const fr = f < 1 ? Math.floor(t * 9 + i) % 2 : 0;
            if (img.dataset.f !== String(fr)) {
              img.dataset.f = String(fr);
              img.src = frames[i][fr];
            }
          });
          raf = requestAnimationFrame(step);
        };
        step();
      } else if (s.phase === 'result') {
        stop();
        (s.result.order as number[]).forEach((hi, pos) => {
          place(hi, 1);
          q(body, `.lane[data-i="${hi}"] .place`).textContent = ORDINAL[pos];
        });
        q(body, `.lane[data-i="${s.result.order[0]}"]`).classList.add('won');
        if (last !== 'result') s.won > 0 ? sfx.coin() : sfx.pop();
      }
      q(body, '.feed').textContent = (s.feed as string[]).join('  ·  ');
      let text = 'Pick a horse. Bets close when the bar runs out';
      let cls = '';
      if (s.phase === 'run') text = "And they're off!";
      else if (s.phase === 'result') {
        const [w, c2] = wonText(s.won);
        text = `${s.horses[s.result.order[0]].name} wins${w}`;
        cls = c2;
      }
      foot.update(s, text, cls);
      last = s.phase;
    },
    action() {
      foot.go();
    },
    unmount: stop,
  };
}

// =========================================================== arm wrestling

export function armWrestling(): GameUI {
  let ctx: GameCtx;
  let foot: ReturnType<typeof betFoot>;
  let last = '';
  let raf = 0;
  let side: string | null = null;
  let dueling = false;
  let countdown = 0;

  const knob = (x: number, smooth: boolean) => {
    const k = q(ctx.body, '.armknob');
    k.style.transition = smooth ? 'left 0.12s linear' : 'none';
    k.style.left = `${50 - Math.max(-1, Math.min(1, x)) * 46}%`;
  };
  const tap = () => {
    if (dueling && side) {
      ctx.send('tap');
      const b = q(ctx.body, '.armtap');
      b.classList.remove('hitme');
      void b.offsetWidth;
      b.classList.add('hitme');
    }
  };

  return {
    mount(c) {
      ctx = c;
      const sideHTML = (sp: string) => `<div class="arm-side" data-side="${sp}"><b class="nm"></b><span class="od"></span><button type="button" class="abet" data-spot="${sp}">Bet on them${CHIPS_HTML}</button></div>`;
      const root = h(`<div class="arm"><div class="arm-row">${sideHTML('a')}<div class="arm-mid"><div class="armbar"><i class="armknob"></i></div><div class="arm-msg"></div><button type="button" class="primary armtap" hidden>TAP!</button></div>${sideHTML('b')}</div><div class="arm-pvp"></div></div>`);
      root.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('[data-spot]');
        if (b) {
          sfx.pop();
          ctx.send('bet', { spot: b.dataset.spot, amt: foot.chip() });
        }
        const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
        if (act) ctx.send(act.dataset.act!, act.dataset.stake ? { stake: Number(act.dataset.stake) } : {});
      });
      q(root, '.armtap').addEventListener('pointerdown', (e) => {
        e.preventDefault();
        tap();
      });
      ctx.body.appendChild(root);
      foot = betFoot(ctx, CHIPS, 'Start');
    },
    update(s) {
      const body = ctx.body;
      const d = s.duel;
      side = s.side;
      clearInterval(countdown);
      cancelAnimationFrame(raf);
      setSpotChips(body, s);
      const names = d ? [d.a, d.b] : s.fighters;
      (['a', 'b'] as const).forEach((sp, i) => {
        const el = q(body, `.arm-side[data-side="${sp}"]`);
        q(el, '.nm').textContent = names[i] + (d && side === sp ? ' (you)' : '');
        q(el, '.od').textContent = d ? money(d.stake) : `pays x${s.odds[i]}`;
        q(el, '.abet').hidden = !!d || s.phase !== 'bet';
        el.classList.toggle('won', d ? d.winner === names[i] : s.phase === 'result' && s.result?.w === i);
      });
      const msg = q(body, '.arm-msg');
      const tapBtn = q(body, '.armtap');
      dueling = false;
      if (d) {
        tapBtn.hidden = !side || d.winner !== null;
        if (d.winner !== null) {
          knob(d.x, true);
          msg.textContent = d.winner === 'draw' ? 'A draw. Stakes returned' : `${d.winner} wins ${money(d.stake)}!`;
          if (last !== 'duelend') d.winner !== 'draw' && side && names[side === 'a' ? 0 : 1] === d.winner ? sfx.coin() : sfx.pop();
          last = 'duelend';
        } else if (d.startsIn > 0) {
          knob(0, false);
          const until = performance.now() + d.startsIn;
          const show = () => {
            const left = until - performance.now();
            if (left <= 0) {
              msg.textContent = side ? 'GO! Tap as fast as you can' : 'GO!';
              dueling = true;
              clearInterval(countdown);
            } else msg.textContent = `Get ready… ${Math.ceil(left / 1000)}`;
          };
          show();
          countdown = window.setInterval(show, 100);
          last = 'duel';
        } else {
          dueling = true;
          knob(d.x, true);
          msg.textContent = side ? 'Tap as fast as you can!' : `${Math.ceil(d.left / 1000)}s left`;
          last = 'duel';
        }
        ctx.setAction(side && d.winner === null ? 'TAP!' : null);
        foot.el.hidden = true;
        q(body, '.arm-pvp').textContent = '';
        return;
      }
      foot.el.hidden = false;
      tapBtn.hidden = true;
      // --- NPC bout ---
      if (s.phase === 'bet') {
        knob(0, false);
        msg.textContent = 'Next bout';
      } else if (s.phase === 'run') {
        const path = s.result.path as number[];
        const t0 = performance.now() - s.ran;
        msg.textContent = 'Wrestling!';
        const step = () => {
          const f = Math.min(0.9999, (performance.now() - t0) / 6800) * (path.length - 1);
          const i = Math.floor(f);
          knob(path[i] + (path[i + 1] - path[i]) * (f - i), false);
          raf = requestAnimationFrame(step);
        };
        step();
      } else {
        knob(s.result.w === 0 ? 1 : -1, true);
        msg.textContent = `${s.fighters[s.result.w]} wins`;
        if (last !== 'result') s.won > 0 ? sfx.coin() : sfx.pop();
      }
      // --- challenge a friend ---
      const pvp = q(body, '.arm-pvp');
      if (s.myChallenge) pvp.innerHTML = `Waiting for someone to accept your ${money(s.challenge.stake)} challenge <button type="button" class="plain" data-act="cancel">Cancel</button>`;
      else if (s.challenge) pvp.innerHTML = `<b>${esc(s.challenge.name)}</b> wants to arm wrestle you for ${money(s.challenge.stake)} <button type="button" class="primary small" data-act="accept">Accept</button>`;
      else pvp.innerHTML = 'Challenge a friend at this table: ' + ARM_STAKES.map((st) => `<button type="button" class="plain" data-act="challenge" data-stake="${st}">${money(st)}</button>`).join(' ');
      let text = 'Bet on a wrestler';
      let cls = '';
      if (s.phase === 'run') text = 'No more bets';
      else if (s.phase === 'result') [text, cls] = [`${s.fighters[s.result.w]} wins${wonText(s.won)[0]}`, wonText(s.won)[1]];
      foot.update(s, text, cls);
      last = s.phase;
    },
    action() {
      if (dueling && side) tap();
      else foot.go();
    },
    unmount() {
      clearInterval(countdown);
      cancelAnimationFrame(raf);
    },
  };
}

// =================================================================== craps

const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const dieHTML = (n: number) => Array.from({ length: 9 }, (_, i) => `<i class="${PIPS[n].includes(i) ? 'on' : ''}"></i>`).join('');

export function craps(): GameUI {
  let ctx: GameCtx;
  let foot: ReturnType<typeof betFoot>;
  let last = '';
  let tumble = 0;

  return {
    mount(c) {
      ctx = c;
      const spot = (sp: string, title: string, sub: string) => `<button type="button" class="crspot" data-spot="${sp}"><b>${title}</b><small>${sub}</small>${CHIPS_HTML}</button>`;
      const root = h(
        `<div class="craps"><div class="cr-top"><div class="puck">OFF</div><div class="dice"><span class="die"></span><span class="die"></span></div><div class="cr-msg"></div></div><div class="cr-bets">${spot('pass', 'PASS LINE', 'Wins on 7 or 11, then on the point. Pays 1 to 1')}${spot('dont', "DON'T PASS", 'Wins on 2 or 3, then on a 7. Pays 1 to 1')}${spot('field', 'FIELD', 'Next roll: 3 4 9 10 11 pay 1 to 1 · 2 pays 2 to 1 · 12 pays 3 to 1')}${spot('any7', 'ANY 7', 'Next roll is a 7. Pays 4 to 1')}</div></div>`,
      );
      root.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('[data-spot]');
        if (!b) return;
        sfx.pop();
        ctx.send('bet', { spot: b.dataset.spot, amt: foot.chip() });
      });
      ctx.body.appendChild(root);
      foot = betFoot(ctx, CHIPS, 'Roll');
    },
    update(s) {
      const body = ctx.body;
      setSpotChips(body, s);
      const dice = body.querySelectorAll<HTMLElement>('.die');
      clearInterval(tumble);
      if (s.phase === 'roll') {
        dice.forEach((d) => d.classList.add('rolling'));
        tumble = window.setInterval(() => dice.forEach((d) => (d.innerHTML = dieHTML(1 + Math.floor(Math.random() * 6)))), 90);
        if (last !== 'roll') sfx.rummage();
      } else {
        dice.forEach((d, i) => {
          d.classList.remove('rolling');
          d.innerHTML = dieHTML(s.dice[i]);
          if (s.phase === 'show' && last === 'roll') {
            d.classList.remove('landed');
            void d.offsetWidth;
            d.classList.add('landed');
          }
        });
      }
      const puck = q(body, '.puck');
      puck.textContent = s.point ? `ON ${s.point}` : 'OFF';
      puck.classList.toggle('on', !!s.point);
      body.querySelectorAll<HTMLElement>('.crspot').forEach((b) => b.classList.toggle('locked', !!s.point && (b.dataset.spot === 'pass' || b.dataset.spot === 'dont')));
      q(body, '.cr-msg').textContent = s.phase === 'roll' ? 'Rolling…' : s.msg;
      let text = s.left > 0 ? (s.point ? 'Field and Any 7 are open' : 'Place your bets') : 'Bet to roll the dice';
      let cls = '';
      if (s.phase === 'roll') text = 'No more bets';
      else if (s.phase === 'show') {
        const [w, c2] = wonText(s.won);
        text = `Rolled ${s.dice[0] + s.dice[1]}${w}`;
        cls = c2;
        if (last !== 'show') s.won > 0 ? sfx.coin() : sfx.pop();
      }
      foot.update(s, text, cls);
      last = s.phase;
    },
    action() {
      foot.go();
    },
    unmount() {
      clearInterval(tumble);
    },
  };
}

// ================================================================== plinko

interface Ball {
  path: number[];
  t0: number;
  mine: boolean;
  win: number;
  bet: number;
  bin: number;
  who: string;
  done: boolean;
}
const STEP_MS = 230;

export function plinko(): GameUI {
  let ctx: GameCtx;
  let cv: HTMLCanvasElement;
  let raf = 0;
  let bet = PLINKO_BETS[0];
  let pendingMine = 0;
  let failsafe = 0;
  const balls: Ball[] = [];
  const flash = new Array(PLINKO_ROWS + 1).fill(0);

  const release = () => {
    if (pendingMine > 0) return;
    clearTimeout(failsafe);
    shared.holdStats = false;
    bus.emit('stats-flush');
  };
  const drop = () => {
    if (shared.money < bet) {
      sfx.deny();
      q(ctx.foot, '.tmsg').textContent = "You can't cover that bet.";
      return;
    }
    // keep the money counter quiet until the ball lands
    shared.holdStats = true;
    clearTimeout(failsafe);
    failsafe = window.setTimeout(() => {
      pendingMine = 0;
      release();
    }, 6000);
    ctx.send('drop', { bet });
  };
  const binColor = (m: number) => (m >= 8 ? '#e23b4a' : m >= 3 ? '#e67e22' : m >= 1 ? '#f2c94c' : m > 0 ? '#8d949c' : '#55606e');

  const draw = () => {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const W = 330;
    const H = 300;
    if (cv.width !== W * dpr) {
      cv.width = W * dpr;
      cv.height = H * dpr;
    }
    const c = cv.getContext('2d')!;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const dx = 28;
    const dy = 23;
    const top = 24;
    const cx = W / 2;
    const at = (k: number, rights: number) => ({ x: cx + (rights - k / 2) * dx, y: top + k * dy });
    // pegs
    c.fillStyle = '#fffdf5';
    for (let k = 0; k < PLINKO_ROWS; k++)
      for (let j = 0; j <= k; j++) {
        const p = at(k, j);
        c.beginPath();
        c.arc(p.x, p.y, 3, 0, 6.3);
        c.fill();
      }
    // bins
    const now = performance.now();
    for (let b = 0; b <= PLINKO_ROWS; b++) {
      const p = at(PLINKO_ROWS, b);
      const lit = Math.max(0, 1 - (now - flash[b]) / 500);
      c.fillStyle = binColor(PLINKO_MULT[b]);
      c.fillRect(p.x - 12, p.y + 4 - lit * 4, 24, 22 + lit * 4);
      if (lit > 0) {
        c.fillStyle = `rgba(255,255,255,${lit * 0.6})`;
        c.fillRect(p.x - 12, p.y + 4 - lit * 4, 24, 22 + lit * 4);
      }
      c.fillStyle = '#241a2b';
      c.font = 'bold 12px "Gamba Digits", "Pixelify Sans", monospace';
      c.textAlign = 'center';
      c.fillText('x' + PLINKO_MULT[b], p.x, p.y + 20);
    }
    // balls
    for (const ball of balls) {
      const t = (now - ball.t0) / STEP_MS;
      const k = Math.min(PLINKO_ROWS, Math.floor(t));
      const f = Math.min(1, t - k);
      const rights = ball.path.slice(0, k).reduce((a, b) => a + b, 0);
      const from = k === 0 && t < 0 ? { x: cx, y: 0 } : at(k, rights);
      let x = from.x;
      let y = from.y - 6;
      if (k < PLINKO_ROWS) {
        const to = at(k + 1, rights + ball.path[k]);
        x = from.x + (to.x - from.x) * f;
        y = from.y - 6 + (to.y - from.y) * f - Math.sin(f * Math.PI) * 9; // a little hop off each peg
      } else if (!ball.done) {
        ball.done = true;
        flash[ball.bin] = now;
        if (ball.mine) {
          pendingMine = Math.max(0, pendingMine - 1);
          release();
          const msg = q(ctx.foot, '.tmsg');
          msg.textContent = ball.win > ball.bet ? `x${PLINKO_MULT[ball.bin]}! Won ${money(ball.win)}` : ball.win > 0 ? `x${PLINKO_MULT[ball.bin]}: ${money(ball.win)} back` : 'Nothing that time';
          msg.className = 'tmsg ' + (ball.win > ball.bet ? 'good' : '');
          ball.win > ball.bet ? sfx.coin() : sfx.pop();
        }
      }
      if (k < PLINKO_ROWS || now - ball.t0 < STEP_MS * PLINKO_ROWS + 400) {
        c.fillStyle = ball.mine ? '#f2c94c' : '#b9aacb';
        c.strokeStyle = '#241a2b';
        c.lineWidth = 2;
        c.beginPath();
        c.arc(x, Math.min(y, top + PLINKO_ROWS * dy + 6), 6, 0, 6.3);
        c.fill();
        c.stroke();
      }
    }
    for (let i = balls.length - 1; i >= 0; i--) if (balls[i].done && now - balls[i].t0 > STEP_MS * PLINKO_ROWS + 500) balls.splice(i, 1);
    raf = requestAnimationFrame(draw);
  };

  return {
    mount(c) {
      ctx = c;
      const root = h('<div class="plinko"><canvas></canvas></div>');
      cv = q<HTMLCanvasElement>(root, 'canvas');
      ctx.body.appendChild(root);
      const bets = h('<div class="chips"></div>');
      const drawBets = () => {
        bets.textContent = '';
        for (const b of PLINKO_BETS) {
          const btn = h(`<button type="button" class="chipbtn pillbet ${b === bet ? 'on' : ''}">${money(b)}</button>`);
          btn.addEventListener('click', () => {
            bet = b;
            drawBets();
          });
          bets.appendChild(btn);
        }
      };
      drawBets();
      const go = h('<button type="button" class="primary">DROP</button>');
      go.addEventListener('click', drop);
      const wrap = h('<div class="betfoot"></div>');
      wrap.append(bets, h('<div class="tmsg">Edges pay big. The middle pays nothing</div>'), go);
      ctx.foot.appendChild(wrap);
      ctx.setAction('Drop');
      draw();
    },
    update() {},
    ev(e) {
      if (e.e !== 'ball') return;
      if (e.me) pendingMine++;
      balls.push({ path: e.path, t0: performance.now(), mine: e.me, win: e.win, bet: e.bet, bin: e.bin, who: e.who, done: false });
    },
    action: drop,
    unmount() {
      cancelAnimationFrame(raf);
      clearTimeout(failsafe);
      pendingMine = 0;
      shared.holdStats = false;
      bus.emit('stats-flush');
    },
  };
}
