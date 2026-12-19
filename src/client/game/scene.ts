// The casino floor: draws the world, moves your character, shows everyone else.

import Phaser from 'phaser';
import { bus, shared, uiBusy } from '../bus';
import { moveVector } from '../input';
import { sfx } from '../audio';
import type { Net } from '../net';
import { INTERACT_RANGE, MOVE_SEND_MS, NPC_SPEED, TILE } from '../../shared/config';
import { MARK_TIERS, markTier, playerSpeed } from '../../shared/economy';
import { MAP_H, MAP_W, blocked, lights, objCenter, signs, slotMachines, staticNpcs, stationDistance, stations, trashCans } from '../../shared/map';
import { DRINKS, barDistance, barRect } from '../../shared/waiter';
import { GAME_NAMES, type GameKind } from '../../shared/games';
import type { Dir, NpcInfo, PlayerInfo, ServerMsg } from '../../shared/protocol';
import {
  CHAR_H,
  CHAR_W,
  SPECIAL_LOOKS,
  drawBottle,
  drawCharSheet,
  drawCoin,
  drawGlow,
  drawGround,
  drawMarker,
  drawObjects,
  drawShadow,
  drawSparkle,
  lookFromSeed,
  nameSeed,
  trashCan,
  type Look,
} from './art';

type WelcomeMsg = Extract<ServerMsg, { t: 'welcome' }>;

/** Filled in by main.ts before the game boots. */
export const session: { net: Net | null; welcome: WelcomeMsg | null } = { net: null, welcome: null };

const FONT = '"Gamba Digits", "Pixelify Sans", monospace';
const INK = '#241a2b';
const WALK_SEQ = [1, 0, 2, 0];
const DEPTH_UI = 100000;

type Target =
  | { kind: 'trash'; id: number; x: number; y: number }
  | { kind: 'npc'; key: string; x: number; y: number }
  | { kind: 'slot'; id: number; x: number; y: number }
  | { kind: 'station'; id: number; x: number; y: number }
  | { kind: 'player'; id: number; name: string; x: number; y: number }
  | { kind: 'mark'; id: number; x: number; y: number }
  | { kind: 'bar'; id: number; x: number; y: number }
  | { kind: 'serve'; id: number; x: number; y: number };

const TARGET_LABEL: Record<Target['kind'], string> = { trash: 'Search', npc: 'Talk', slot: 'Play', station: 'Play', player: 'Give $', mark: 'Pickpocket', bar: 'Take order', serve: 'Serve drink' };
const slotCentres = slotMachines.map(objCenter);

/** A character on screen: sprite, shadow, name tag, speech bubble. */
class Avatar {
  x = 0;
  y = 0;
  dir: Dir = 0;
  moving = false;
  sprite: Phaser.GameObjects.Image;
  private shadow: Phaser.GameObjects.Image;
  private label: Phaser.GameObjects.Text | null = null;
  private status: Phaser.GameObjects.Text | null = null;
  private bubble: Phaser.GameObjects.Text | null = null;
  private bubbleTimer: Phaser.Time.TimerEvent | null = null;
  private stepClock = Math.random() * 400;

  constructor(private scene: CasinoScene, texKey: string, name: string | null, nameColor = '#ffffff') {
    this.shadow = scene.add.image(0, 0, 'shadow');
    this.sprite = scene.add.image(0, 0, texKey, 0).setOrigin(0.5, 22 / CHAR_H);
    if (name) this.label = scene.worldText(0, 0, name, 5, { color: nameColor }).setOrigin(0.5, 1).setDepth(DEPTH_UI);
  }

  place(x: number, y: number) {
    this.x = x;
    this.y = y;
  }

  /** Call every frame. */
  render(dtMs: number) {
    if (this.moving) this.stepClock += dtMs;
    else this.stepClock = 0;
    const frame = this.moving ? WALK_SEQ[Math.floor(this.stepClock / 130) % 4] : 0;
    this.sprite.setFrame(this.dir * 3 + frame);
    const px = Math.round(this.x);
    const py = Math.round(this.y);
    this.sprite.setPosition(px, py).setDepth(py);
    this.shadow.setPosition(px, py - 1).setDepth(py - 0.5);
    this.label?.setPosition(px, py - 23);
    this.status?.setPosition(px, py - 29);
    this.bubble?.setPosition(px, py - (this.status ? 36 : this.label ? 30 : 24));
  }

  say(text: string) {
    this.bubble?.destroy();
    this.bubbleTimer?.remove();
    const b = this.scene
      .worldText(Math.round(this.x), Math.round(this.y) - 30, text, 5, { color: INK, stroke: false, wrap: 96 })
      .setOrigin(0.5, 1)
      .setDepth(DEPTH_UI + 1)
      .setBackgroundColor('#fffdf5');
    this.scene.padText(b, 2);
    this.bubble = b;
    const full = b.scale;
    b.setScale(full * 0.4);
    this.scene.tweens.add({ targets: b, scale: full, duration: 160, ease: 'Back.easeOut' });
    this.bubbleTimer = this.scene.time.delayedCall(4200 + text.length * 40, () => {
      this.scene.tweens.add({
        targets: b,
        alpha: 0,
        duration: 300,
        onComplete: () => {
          this.scene.dropText(b);
          if (this.bubble === b) this.bubble = null;
        },
      });
    });
  }

  /** A small line over the name: which game this player is at. */
  setStatus(text: string | null) {
    if (this.status) this.scene.dropText(this.status);
    this.status = text ? this.scene.worldText(Math.round(this.x), Math.round(this.y) - 29, text, 4, { color: '#f2c94c' }).setOrigin(0.5, 1).setDepth(DEPTH_UI) : null;
  }

  destroy() {
    this.sprite.destroy();
    if (this.status) this.scene.dropText(this.status);
    this.shadow.destroy();
    if (this.label) this.scene.dropText(this.label);
    if (this.bubble) this.scene.dropText(this.bubble);
    this.bubbleTimer?.remove();
  }
}

interface Remote {
  av: Avatar;
  tx: number;
  ty: number;
  mv: boolean;
  name: string;
}

interface NpcEnt {
  av: Avatar;
  tx: number;
  ty: number;
}

export class CasinoScene extends Phaser.Scene {
  private net!: Net;
  private me!: Avatar;
  private myId = 0;
  private others = new Map<number, Remote>();
  private npcs = new Map<number, NpcEnt>();

  private trashHas: boolean[] = [];
  private trashImg: Phaser.GameObjects.Image[] = [];
  private trashSpark: Phaser.GameObjects.Image[] = [];

  private texts = new Set<{ t: Phaser.GameObjects.Text; base: number; stroke: boolean; wrap: number; pad: number }>();
  private zoom = 3;

  private marker!: Phaser.GameObjects.Image;
  private jobMark!: Phaser.GameObjects.Image;
  private jobArrow!: Phaser.GameObjects.Triangle;
  private jobGlass!: Phaser.GameObjects.Rectangle;
  private target: Target | null = null;

  private lastSend = 0;
  private lastSent = { x: 0, y: 0, d: 0 as Dir, mv: false };
  private busyUntil = 0;
  private busyTotal = 0;
  private busyBar: Phaser.GameObjects.Rectangle[] = [];

  constructor() {
    super('casino');
  }

  // ------------------------------------------------------------ helpers

  /** Text that lives in the world but stays sharp at any zoom level. */
  worldText(x: number, y: number, str: string, base: number, opts: { color?: string; stroke?: boolean; wrap?: number; bold?: boolean } = {}) {
    const t = this.add.text(x, y, str, { fontFamily: FONT, fontStyle: opts.bold ? 'bold' : 'normal', color: opts.color ?? '#ffffff', align: 'center' });
    const entry = { t, base, stroke: opts.stroke !== false, wrap: opts.wrap ?? 0, pad: 0 };
    this.texts.add(entry);
    this.fitText(entry);
    return t;
  }

  padText(t: Phaser.GameObjects.Text, pad: number) {
    for (const e of this.texts)
      if (e.t === t) {
        e.pad = pad;
        this.fitText(e);
      }
  }

  dropText(t: Phaser.GameObjects.Text) {
    for (const e of this.texts) if (e.t === t) this.texts.delete(e);
    t.destroy();
  }

  private fitText(e: { t: Phaser.GameObjects.Text; base: number; stroke: boolean; wrap: number; pad: number }) {
    const z = this.zoom;
    e.t.setFontSize(Math.round(e.base * z));
    if (e.stroke) e.t.setStroke(INK, Math.max(2, z));
    if (e.wrap) e.t.setWordWrapWidth(e.wrap * z);
    if (e.pad) e.t.setPadding(e.pad * z, e.pad * z * 0.6, e.pad * z, e.pad * z * 0.6);
    e.t.setScale(1 / z);
  }

  private charTexture(key: string, look: Look): string {
    const texKey = 'char_' + key;
    if (!this.textures.exists(texKey)) {
      const tex = this.textures.addCanvas(texKey, drawCharSheet(look))!;
      for (let row = 0; row < 4; row++) for (let f = 0; f < 3; f++) tex.add(row * 3 + f, 0, f * CHAR_W, row * CHAR_H, CHAR_W, CHAR_H);
    }
    return texKey;
  }

  // -------------------------------------------------------------- create

  create() {
    this.net = session.net!;
    const w = session.welcome!;
    this.zoom = this.pickZoom();

    // --- textures drawn in code ---
    const { ground, wallRuns } = drawGround();
    this.textures.addCanvas('ground', ground);
    this.textures.addCanvas('shadow', drawShadow());
    this.textures.addCanvas('marker', drawMarker());
    this.textures.addCanvas('sparkle', drawSparkle());
    this.textures.addCanvas('coin', drawCoin());
    this.textures.addCanvas('bottle', drawBottle());
    this.textures.addCanvas('glow', drawGlow());
    this.textures.addCanvas('trash_full', trashCan(true));
    this.textures.addCanvas('trash_empty', trashCan(false));

    this.add.image(0, 0, 'ground').setOrigin(0).setDepth(-1000);

    // Walls are two tiles tall: the top half is a strip that characters can walk behind.
    wallRuns.forEach((run, i) => {
      this.textures.addCanvas('wall_' + i, run.canvas);
      this.add.image(run.x * TILE, run.y * TILE, 'wall_' + i).setOrigin(0).setDepth((run.y + 2) * TILE - 1);
    });

    for (const s of drawObjects()) {
      if (!this.textures.exists(s.key)) this.textures.addCanvas(s.key, s.canvas);
      const o = s.obj;
      const bottom = (o.y + o.h) * TILE;
      this.add.image(o.x * TILE, bottom, s.key).setOrigin(0, 1).setDepth(bottom);
      if (o.type === 'lamp') {
        // a pool of warm light on the pavement, and a small halo around the lantern
        this.add.image(o.x * TILE + 8, bottom + 14, 'glow').setDepth(-900).setScale(1.5, 0.55).setAlpha(0.55).setBlendMode(Phaser.BlendModes.ADD);
        this.add.image(o.x * TILE + 8, bottom - 38, 'glow').setDepth(bottom + 1).setScale(0.3).setAlpha(0.8).setBlendMode(Phaser.BlendModes.ADD);
      }
    }

    // --- pools of coloured light on the floor (chandeliers, neon, the TV wall) ---
    for (const l of lights) {
      const img = this.add.image(l.x * TILE, l.y * TILE, 'glow').setDepth(-940).setScale(l.size * 1.6, l.size).setAlpha(0.3).setTint(l.color).setBlendMode(Phaser.BlendModes.ADD);
      this.tweens.add({ targets: img, alpha: { from: 0.3, to: 0.2 }, duration: 1800 + Math.random() * 1600, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    }

    // --- trash cans (they change appearance, so they are individual sprites) ---
    this.trashHas = w.trash.slice();
    trashCans.forEach((o, i) => {
      const bottom = (o.y + 1) * TILE;
      const img = this.add.image(o.x * TILE + 8, bottom, this.trashHas[i] ? 'trash_full' : 'trash_empty').setOrigin(0.5, 1).setDepth(bottom);
      const spark = this.add.image(o.x * TILE + 12, bottom - 21, 'sparkle').setDepth(bottom + 1).setVisible(this.trashHas[i]);
      this.tweens.add({ targets: spark, alpha: { from: 1, to: 0.15 }, scale: { from: 1, to: 0.5 }, angle: 90, duration: 700, yoyo: true, repeat: -1, delay: i * 130 });
      this.trashImg.push(img);
      this.trashSpark.push(spark);
    });

    // --- signs ---
    for (const s of signs) {
      const t = this.worldText(s.x * TILE, s.y * TILE, s.text, s.big ? 13 : s.floor ? 9 : 7, { color: s.color, bold: true });
      t.setOrigin(0.5, 0.5);
      if (s.floor) t.setDepth(-950).setAlpha(0.55);
      else {
        t.setDepth((Math.round(s.y) + 1) * TILE + 2);
        t.setShadow(0, 0, s.color, 8, false, true);
      }
    }

    // --- characters who never move ---
    for (const n of staticNpcs) {
      const av = new Avatar(this, this.charTexture(n.key, SPECIAL_LOOKS[n.key]), n.name, '#ffe9a8');
      av.place(n.x, n.y);
      av.render(0);
    }

    // --- you ---
    this.myId = w.id;
    this.me = new Avatar(this, this.charTexture('p_' + w.name.toLowerCase(), lookFromSeed(nameSeed(w.name))), w.name, '#9bf0a8');
    this.me.place(w.x, w.y);
    this.lastSent = { x: w.x, y: w.y, d: 0, mv: false };

    this.marker = this.add.image(0, 0, 'marker').setDepth(DEPTH_UI + 2).setVisible(false);
    this.jobMark = this.add.image(0, 0, 'marker').setDepth(DEPTH_UI + 2).setTint(0xff7ab8).setScale(1.5).setVisible(false);
    this.jobArrow = this.add.triangle(0, 0, 0, 7, 4, 0, 8, 7, 0xff7ab8).setStrokeStyle(1, 0x241a2b).setDepth(DEPTH_UI + 2).setVisible(false);
    this.jobGlass = this.add.rectangle(0, 0, 4, 5, 0xffffff).setStrokeStyle(1, 0x241a2b).setDepth(DEPTH_UI + 1).setVisible(false);
    this.busyBar = [
      this.add.rectangle(0, 0, 18, 4, 0x241a2b).setDepth(DEPTH_UI + 3).setVisible(false),
      this.add.rectangle(0, 0, 16, 2, 0xf2c94c).setOrigin(0, 0.5).setDepth(DEPTH_UI + 4).setVisible(false),
    ];

    // --- camera ---
    const cam = this.cameras.main;
    cam.setBounds(0, 0, MAP_W * TILE, MAP_H * TILE);
    cam.setZoom(this.zoom);
    cam.startFollow(this.me.sprite, true, 1, 1, 0, 10);
    this.scale.on('resize', () => this.onResize());

    this.applyWelcome(w);
    this.net.setGameHandler((m) => this.onNet(m));
    bus.on('world-action', () => this.onAction());
    bus.emit('scene-ready');
  }

  private pickZoom(): number {
    const h = this.scale.height;
    const w = this.scale.width;
    // Aim to show roughly 11-17 tiles top to bottom, at a whole-number zoom so pixels stay crisp.
    return Phaser.Math.Clamp(Math.round(Math.min(h / 250, w / 380)), 2, 6);
  }

  private onResize() {
    const z = this.pickZoom();
    if (z !== this.zoom) {
      this.zoom = z;
      this.cameras.main.setZoom(z);
      for (const e of this.texts) this.fitText(e);
    }
  }

  // ----------------------------------------------------------- networking

  /** (Re)build everything the server knows about. Also runs after a reconnect. */
  private applyWelcome(w: WelcomeMsg) {
    this.myId = w.id;
    for (const r of this.others.values()) r.av.destroy();
    this.others.clear();
    for (const p of w.players) this.addPlayer(p);
    for (const n of w.npcs) this.setNpc(n, true);
    w.trash.forEach((has, i) => this.setTrash(i, has, false));
    if (Math.hypot(this.me.x - w.x, this.me.y - w.y) > 40) this.me.place(w.x, w.y);
    this.busyUntil = 0;
    this.emitPlayers();
  }

  private emitPlayers() {
    bus.emit('players', [shared.name, ...[...this.others.values()].map((r) => r.name)]);
  }

  private addPlayer(p: PlayerInfo) {
    if (p.id === this.myId) return;
    this.others.get(p.id)?.av.destroy();
    const av = new Avatar(this, this.charTexture('p_' + p.name.toLowerCase(), lookFromSeed(nameSeed(p.name))), p.name);
    av.place(p.x, p.y);
    av.dir = p.d;
    if (p.g) av.setStatus(`at ${GAME_NAMES[p.g].toLowerCase()}`);
    this.others.set(p.id, { av, tx: p.x, ty: p.y, mv: p.mv, name: p.name });
  }

  private setNpc(n: { i: number; seed?: number; x: number; y: number; tx: number; ty: number }, snap: boolean) {
    let ent = this.npcs.get(n.i);
    if (!ent) {
      const seed = (n as NpcInfo).seed ?? n.i;
      const av = new Avatar(this, this.charTexture('n_' + seed, lookFromSeed(seed)), null);
      av.place(n.x, n.y);
      ent = { av, tx: n.tx, ty: n.ty };
      this.npcs.set(n.i, ent);
    }
    if (snap || Math.hypot(ent.av.x - n.x, ent.av.y - n.y) > 24) ent.av.place(n.x, n.y);
    ent.tx = n.tx;
    ent.ty = n.ty;
  }

  private setTrash(i: number, has: boolean, animate: boolean) {
    if (!this.trashImg[i]) return;
    const changed = this.trashHas[i] !== has;
    this.trashHas[i] = has;
    this.trashImg[i].setTexture(has ? 'trash_full' : 'trash_empty');
    this.trashSpark[i].setVisible(has);
    if (animate && changed) this.tweens.add({ targets: this.trashImg[i], scaleY: { from: 0.82, to: 1 }, scaleX: { from: 1.15, to: 1 }, duration: 260, ease: 'Back.easeOut' });
  }

  private onNet(m: ServerMsg) {
    switch (m.t) {
      case 'welcome':
        this.applyWelcome(m);
        break;
      case 'join':
        this.addPlayer(m.p);
        this.emitPlayers();
        bus.emit('chatline', { system: true, s: `${m.p.name} walked in.` });
        break;
      case 'leave': {
        const r = this.others.get(m.id);
        if (r) {
          bus.emit('chatline', { system: true, s: `${r.name} left.` });
          r.av.destroy();
          this.others.delete(m.id);
          this.emitPlayers();
        }
        break;
      }
      case 's':
        for (const [id, x, y, d, mv] of m.p) {
          const r = this.others.get(id);
          if (!r) continue;
          r.tx = x;
          r.ty = y;
          r.av.dir = d;
          r.mv = mv === 1;
        }
        break;
      case 'npc':
        this.setNpc(m, false);
        break;
      case 'chat': {
        const av = m.id === this.myId ? this.me : this.others.get(m.id)?.av;
        av?.say(m.s);
        if (m.id !== this.myId) sfx.pop();
        bus.emit('chatline', { name: m.name, s: m.s, self: m.id === this.myId });
        break;
      }
      case 'trash':
        this.setTrash(m.id, m.has, true);
        break;
      case 'day':
        this.trashHas.forEach((_, i) => this.setTrash(i, true, true));
        break;
      case 'busy':
        this.busyTotal = m.ms;
        this.busyUntil = this.time.now + m.ms;
        sfx.rummage();
        if (this.trashImg[m.id]) this.tweens.add({ targets: this.trashImg[m.id], angle: { from: -7, to: 7 }, duration: 90, yoyo: true, repeat: Math.floor(m.ms / 180), onComplete: () => this.trashImg[m.id].setAngle(0) });
        break;
      case 'me':
        shared.money = m.money;
        shared.bottles = m.bottles;
        shared.skills = m.skills;
        shared.heat = m.heat;
        bus.emit('stats', m);
        if (m.found) {
          this.busyUntil = 0;
          sfx.found();
          this.floatText(`+${m.found} bottle${m.found === 1 ? '' : 's'}`, '#9bf0a8');
          this.burst('bottle', this.target?.x ?? this.me.x, (this.target?.y ?? this.me.y) - 10, m.found);
        }
        if (m.gain) {
          sfx.coin();
          this.floatText(`+$${m.gain}`, '#f2c94c');
          // coins fly in from whoever paid you: Gus if you're selling, otherwise whatever you're facing
          const gus = staticNpcs[0];
          const nearGus = Math.hypot(this.me.x - gus.x, this.me.y - gus.y) < 60;
          const fx = nearGus ? gus.x : (this.target?.x ?? this.me.x);
          const fy = nearGus ? gus.y - 14 : (this.target?.y ?? this.me.y) - 14;
          this.burst('coin', fx, fy, Math.min(8, 2 + Math.floor(m.gain / 4)));
        }
        break;
      case 'fix':
        this.me.place(m.x, m.y);
        break;
      case 'pop': {
        const av = m.id === this.myId ? this.me : this.others.get(m.id)?.av;
        if (av) this.floatText(m.s, m.good ? '#9bf0a8' : '#ff6b6b', av);
        break;
      }
      case 'at': {
        const av = m.id === this.myId ? this.me : this.others.get(m.id)?.av;
        av?.setStatus(m.g ? `at ${GAME_NAMES[m.g as GameKind].toLowerCase()}` : null);
        break;
      }
      case 'nsay':
        this.npcs.get(m.i)?.av.say(m.s);
        break;
      case 'toast':
        this.busyUntil = 0;
        bus.emit('toast', m.s);
        break;
    }
  }

  // --------------------------------------------------------------- effects

  private floatText(str: string, color: string, over: Avatar = this.me) {
    const t = this.worldText(Math.round(over.x), Math.round(over.y) - 30, str, 7, { color, bold: true }).setOrigin(0.5, 1).setDepth(DEPTH_UI + 5);
    this.tweens.add({ targets: t, y: t.y - 20, duration: 1100, ease: 'Cubic.easeOut' });
    this.tweens.add({ targets: t, alpha: 0, delay: 750, duration: 350, onComplete: () => this.dropText(t) });
  }

  /** Little icons that fly from a spot to your character. */
  private burst(tex: string, fromX: number, fromY: number, count: number) {
    for (let i = 0; i < count; i++) {
      const img = this.add.image(fromX, fromY, tex).setDepth(DEPTH_UI + 4);
      const midX = fromX + (Math.random() - 0.5) * 30;
      const midY = fromY - 14 - Math.random() * 14;
      this.tweens.chain({
        targets: img,
        tweens: [
          { x: midX, y: midY, duration: 180, delay: i * 70, ease: 'Quad.easeOut' },
          { x: () => this.me.x, y: () => this.me.y - 12, duration: 280, ease: 'Quad.easeIn' },
        ],
        onComplete: () => img.destroy(),
      });
    }
  }

  // --------------------------------------------------------------- actions

  private onAction() {
    if (uiBusy() || shared.locked || this.time.now < this.busyUntil) return;
    const t = this.target;
    if (!t) return;
    if (t.kind === 'trash') {
      if (!this.trashHas[t.id]) {
        sfx.deny();
        bus.emit('toast', 'Empty. Cans refill after a few minutes, and every new day.');
        return;
      }
      this.net.send({ t: 'act', k: 'trash', id: t.id });
    } else if (t.kind === 'npc') bus.emit('talk', t.key);
    else if (t.kind === 'slot') bus.emit('open-slots', t.id);
    else if (t.kind === 'station') bus.emit('open-table', t.id);
    else if (t.kind === 'player') bus.emit('give', { id: t.id, name: t.name });
    else if (t.kind === 'mark') this.net.send({ t: 'pick', i: t.id });
    else if (t.kind === 'bar') this.net.send({ t: 'job', a: 'order' });
    else if (t.kind === 'serve') this.net.send({ t: 'job', a: 'serve' });
  }

  private findTarget(): Target | null {
    const px = this.me.x;
    const py = this.me.y - 4;
    let best: Target | null = null;
    let bestD = INTERACT_RANGE - 3;
    // Carrying a drink to this table? Serving comes before anything else here.
    const job = shared.job;
    if (job) {
      const st = stations[job.dest];
      if (stationDistance(st, px, py) < 24) return { kind: 'serve', id: st.id, x: (st.x0 + st.x1) / 2, y: st.y0 + 6 };
    }
    {
      const d = barDistance(px, py) + 14;
      if (d < bestD + 2) {
        bestD = d - 2;
        best = { kind: 'bar', id: 0, x: Phaser.Math.Clamp(px, barRect.x0 + 8, barRect.x1 - 8), y: barRect.y0 + 10 };
      }
    }
    trashCans.forEach((o, i) => {
      const c = objCenter(o);
      const d = Math.hypot(px - c.x, py - c.y);
      if (d < bestD) {
        bestD = d;
        best = { kind: 'trash', id: i, x: c.x, y: c.y };
      }
    });
    for (const n of staticNpcs) {
      const d = Math.hypot(px - n.x, py - (n.y - 4));
      if (d < bestD + 6) {
        bestD = d - 6;
        best = { kind: 'npc', key: n.key, x: n.x, y: n.y - 4 };
      }
    }
    slotCentres.forEach((c, i) => {
      const d = Math.hypot(px - c.x, py - c.y);
      if (d < bestD) {
        bestD = d;
        best = { kind: 'slot', id: i, x: c.x, y: c.y };
      }
    });
    for (const st of stations) {
      const d = stationDistance(st, px, py) + 14; // measured from the table's edge, so add a little to compare fairly
      if (d < bestD + 2) {
        bestD = d - 2;
        best = { kind: 'station', id: st.id, x: (st.x0 + st.x1) / 2, y: st.y0 + 6 };
      }
    }
    // Standing at a table always means the table: friends crowd round the same spot,
    // and you should still be able to join them.
    if (best && (best as Target).kind === 'station') return best;
    // People come last: you have to be right next to someone to give or to steal.
    for (const [id, r] of this.others) {
      const d = Math.hypot(px - r.av.x, py - (r.av.y - 4));
      if (d < 22 && d + 4 < bestD) {
        bestD = d + 4;
        best = { kind: 'player', id, name: r.name, x: r.av.x, y: r.av.y - 4 };
      }
    }
    for (const [i, n] of this.npcs) {
      const d = Math.hypot(px - n.av.x, py - (n.av.y - 4));
      if (d < 20 && d + 8 < bestD) {
        bestD = d + 8;
        best = { kind: 'mark', id: i, x: n.av.x, y: n.av.y - 4 };
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- update

  update(time: number, delta: number) {
    const dtMs = Math.min(delta, 60);
    const dt = dtMs / 1000;
    const busy = time < this.busyUntil;

    // --- your movement (collision is checked locally, then verified by the server) ---
    const v = busy ? { x: 0, y: 0 } : moveVector();
    const me = this.me;
    let moved = false;
    if (v.x !== 0 || v.y !== 0) {
      const speed = playerSpeed(shared.skills);
      const dx = v.x * speed * dt;
      const dy = v.y * speed * dt;
      if (dx !== 0 && !blocked(me.x + dx, me.y)) {
        me.x += dx;
        moved = true;
      }
      if (dy !== 0 && !blocked(me.x, me.y + dy)) {
        me.y += dy;
        moved = true;
      }
      me.dir = Math.abs(v.x) > Math.abs(v.y) ? (v.x < 0 ? 1 : 2) : v.y < 0 ? 3 : 0;
    }
    me.moving = moved;
    me.render(dtMs);

    if (time - this.lastSend >= MOVE_SEND_MS) {
      const s = this.lastSent;
      const rx = Math.round(me.x * 10) / 10;
      const ry = Math.round(me.y * 10) / 10;
      if (rx !== s.x || ry !== s.y || me.dir !== s.d || me.moving !== s.mv) {
        this.net.send({ t: 'm', x: rx, y: ry, d: me.dir, mv: me.moving });
        this.lastSent = { x: rx, y: ry, d: me.dir, mv: me.moving };
        this.lastSend = time;
      }
    }

    // --- other players: glide toward their latest reported position ---
    const k = 1 - Math.exp(-dt * 14);
    for (const r of this.others.values()) {
      const dx = r.tx - r.av.x;
      const dy = r.ty - r.av.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 80) r.av.place(r.tx, r.ty);
      else r.av.place(r.av.x + dx * k, r.av.y + dy * k);
      r.av.moving = r.mv || dist > 1.5;
      r.av.render(dtMs);
    }

    // --- NPCs stroll to wherever the server last sent them ---
    for (const n of this.npcs.values()) {
      const dx = n.tx - n.av.x;
      const dy = n.ty - n.av.y;
      const dist = Math.hypot(dx, dy);
      const step = NPC_SPEED * dt;
      if (dist <= step) {
        n.av.place(n.tx, n.ty);
        n.av.moving = false;
      } else {
        n.av.place(n.av.x + (dx / dist) * step, n.av.y + (dy / dist) * step);
        n.av.moving = true;
        n.av.dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 1 : 2) : dy < 0 ? 3 : 0;
      }
      n.av.render(dtMs);
    }

    // --- what can you interact with right now? ---
    const t = uiBusy() ? null : this.findTarget();
    const key = (x: Target | null) => (x ? x.kind + (x.kind === 'npc' ? x.key : x.id) : '');
    const changed = key(t) !== key(this.target);
    this.target = t; // refreshed every frame, because people move
    // a mark's prompt shows how fat their wallet is: $, $$ or $$$
    if (changed) bus.emit('target', t ? (t.kind === 'mark' ? `Pickpocket ${MARK_TIERS[markTier(t.id, shared.day)].tag}` : t.kind === 'station' ? GAME_NAMES[stations[t.id].game] : TARGET_LABEL[t.kind]) : null);
    if (t && !busy) {
      this.marker.setVisible(true).setPosition(Math.round(t.x), Math.round(t.y) - (t.kind === 'trash' ? 22 : 34) + Math.round(Math.sin(time / 160) * 2));
    } else this.marker.setVisible(false);

    // --- waiter job: a marker over the guest's table, an arrow to it, the glass in your hand ---
    const job = shared.job;
    if (job) {
      const st = stations[job.dest];
      const gx = (st.x0 + st.x1) / 2;
      const gy = (st.y0 + st.y1) / 2;
      this.jobMark.setVisible(true).setPosition(Math.round(gx), Math.round(st.y0) - 14 + Math.round(Math.sin(time / 140) * 3));
      const ang = Math.atan2(gy - me.y, gx - me.x);
      const far = Math.hypot(gx - me.x, gy - me.y) > 70;
      this.jobArrow.setVisible(far).setPosition(Math.round(me.x + Math.cos(ang) * 24), Math.round(me.y - 8 + Math.sin(ang) * 24)).setRotation(ang + Math.PI / 2);
      this.jobGlass.setVisible(true).setPosition(Math.round(me.x) + 7, Math.round(me.y) - 11).setFillStyle(Phaser.Display.Color.HexStringToColor(DRINKS[job.drink].color).color);
    } else if (this.jobMark.visible) {
      this.jobMark.setVisible(false);
      this.jobArrow.setVisible(false);
      this.jobGlass.setVisible(false);
    }

    // --- "searching..." progress bar ---
    const [bg, fill] = this.busyBar;
    if (busy) {
      const p = 1 - (this.busyUntil - time) / this.busyTotal;
      bg.setVisible(true).setPosition(Math.round(me.x), Math.round(me.y) - 32);
      fill.setVisible(true).setPosition(Math.round(me.x) - 8, Math.round(me.y) - 32);
      fill.width = Math.max(1, Math.round(16 * p));
    } else {
      bg.setVisible(false);
      fill.setVisible(false);
    }
  }
}

export function startGame(parent: string): Phaser.Game {
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    backgroundColor: '#1a1524',
    pixelArt: true,
    roundPixels: true,
    banner: false,
    audio: { noAudio: true },
    input: { keyboard: false, mouse: false, touch: false, gamepad: false },
    scale: { mode: Phaser.Scale.RESIZE, width: '100%', height: '100%' },
    scene: [CasinoScene],
  });
  // Handy when poking around in the browser console.
  (window as unknown as { gamba: unknown }).gamba = game;
  return game;
}
