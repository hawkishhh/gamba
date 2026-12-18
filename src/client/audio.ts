// Sound is synthesised on the fly with WebAudio: no audio files to load.

let ctx: AudioContext | null = null;
let muted = false;
try {
  muted = localStorage.getItem('gamba_muted') === '1';
} catch {
  /* storage unavailable */
}

/** Browsers only allow sound after a tap or key press, so call this from one. */
export function unlockAudio() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    /* no audio on this device */
  }
}

export function isMuted() {
  return muted;
}

export function setMuted(m: boolean) {
  muted = m;
  try {
    localStorage.setItem('gamba_muted', m ? '1' : '0');
  } catch {
    /* ignore */
  }
}

function tone(freq: number, dur: number, type: OscillatorType = 'square', vol = 0.05, delay = 0, slideTo?: number) {
  if (!ctx || muted || ctx.state !== 'running') return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise(dur: number, vol = 0.04, delay = 0) {
  if (!ctx || muted || ctx.state !== 'running') return;
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  const gain = ctx.createGain();
  gain.gain.value = vol;
  src.buffer = buf;
  src.connect(gain).connect(ctx.destination);
  src.start(ctx.currentTime + delay);
}

export const sfx = {
  coin() {
    tone(988, 0.08, 'square', 0.045);
    tone(1319, 0.22, 'square', 0.045, 0.08);
  },
  found() {
    tone(660, 0.07, 'triangle', 0.08);
    tone(880, 0.12, 'triangle', 0.08, 0.07);
  },
  pop() {
    tone(520, 0.06, 'triangle', 0.06, 0, 760);
  },
  deny() {
    tone(180, 0.14, 'sawtooth', 0.04, 0, 120);
  },
  rummage() {
    for (let i = 0; i < 5; i++) noise(0.09, 0.035, i * 0.22 + Math.random() * 0.05);
  },
  chime() {
    [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.35, 'triangle', 0.07, i * 0.13));
  },
  /**
   * One syllable of NPC babble. Each letter gets its own pitch around the
   * speaker's base note, so every character has a recognisable voice.
   */
  babble(ch: string, base: number) {
    if (!base) return;
    const code = ch.toLowerCase().charCodeAt(0);
    if (code < 97 || code > 122) return;
    const vowel = 'aeiou'.includes(ch.toLowerCase());
    const semis = ((code * 7) % 9) - 4 + (vowel ? 3 : 0);
    const f = base * Math.pow(2, semis / 12);
    tone(f, 0.075, 'square', 0.035, 0, f * (vowel ? 1.06 : 0.94));
  },
};
