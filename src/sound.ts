// Sound effects. Zombie voices are recordings (assets/sounds/zombies, CC0, see CREDITS.md);
// gunshots are made here from filtered noise and a low thump, so each gun can sound its own.
// Everything is a no-op where there is no Web Audio (the balance sim runs the game in Node).

import { onSettings, settings } from './settings';

const MUTE_KEY = 'zombietown-mute';

/** Which recordings play for what. Numbers are assets/sounds/zombies/zombie-N.wav. */
const POOLS = {
  groan: [15, 16, 17, 18, 20, 21, 23],
  attack: [1, 2, 3, 4, 5, 6, 7, 22, 24],
  death: [8, 9, 10, 11, 12, 13, 14, 19],
} as const;
export type Voice = keyof typeof POOLS;

/** Most of each voice playing at once, and the least gap between two starts, in seconds. */
const LIMITS: Record<Voice, { voices: number; gap: number; vol: number }> = {
  groan: { voices: 2, gap: 0.9, vol: 0.35 },
  attack: { voices: 2, gap: 0.25, vol: 0.6 },
  death: { voices: 3, gap: 0.12, vol: 0.4 },
};

export type GunSound = 'rifle' | 'shotgun' | 'sniper';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
/** Effects and music each have their own level under the master. */
let sfxBus: GainNode | null = null;
let musicBus: GainNode | null = null;
let noise: AudioBuffer | null = null;
const buffers: Partial<Record<Voice, AudioBuffer[]>> = {};
const playing: Record<Voice, number> = { groan: 0, attack: 0, death: 0 };
const lastStart: Record<Voice, number> = { groan: -9, attack: -9, death: -9 };
let lastShot = -9;

function loadMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}
let muted = typeof localStorage === 'undefined' ? true : loadMuted();

export function isMuted(): boolean {
  return muted;
}

export function setMuted(value: boolean): void {
  muted = value;
  try {
    localStorage.setItem(MUTE_KEY, value ? '1' : '0');
  } catch {
    /* the choice still holds for this visit */
  }
  applyLevels();
}

/** Set the master, effects and music gains from the mute switch and settings. */
function applyLevels(): void {
  if (!ctx || !master || !sfxBus || !musicBus) return;
  const t = ctx.currentTime;
  master.gain.setTargetAtTime(muted ? 0 : settings.master, t, 0.02);
  sfxBus.gain.setTargetAtTime(settings.sfx, t, 0.02);
  musicBus.gain.setTargetAtTime(settings.music * 0.6, t, 0.05);
}
onSettings(applyLevels);

/** The running audio graph for music.ts, once the player has unlocked audio. */
export function musicOut(): { ctx: AudioContext; bus: GainNode; noise: AudioBuffer } | null {
  return ctx && musicBus && noise ? { ctx, bus: musicBus, noise } : null;
}

/** Start audio. Browsers only allow it after a tap or key press, so this runs on the first one. */
export function unlockAudio(): void {
  if (typeof AudioContext === 'undefined') return;
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : settings.master;
    sfxBus = ctx.createGain();
    sfxBus.gain.value = settings.sfx;
    musicBus = ctx.createGain();
    musicBus.gain.value = settings.music * 0.6;
    sfxBus.connect(master);
    musicBus.connect(master);
    // A gentle limiter so a big fight doesn't clip.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 6;
    master.connect(comp).connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    void loadVoices(ctx);
  }
  if (ctx.state === 'suspended') void ctx.resume();
}

/** Silence everything while the app is put away; the next tap or resume starts it again. */
export function suspendAudio(): void {
  if (ctx?.state === 'running') void ctx.suspend();
}

async function loadVoices(ac: AudioContext): Promise<void> {
  for (const voice of Object.keys(POOLS) as Voice[]) {
    const list = await Promise.all(
      POOLS[voice].map(async (n) => {
        try {
          const res = await fetch(`/assets/sounds/zombies/zombie-${n}.wav`);
          return await ac.decodeAudioData(await res.arrayBuffer());
        } catch {
          return null;
        }
      }),
    );
    buffers[voice] = list.filter((b): b is AudioBuffer => !!b);
  }
}

const ready = (): boolean => !!ctx && !!sfxBus && !muted && ctx.state === 'running';

/**
 * A zombie voice. `near` is 1 right at the player and 0 at the edge of hearing; quieter calls
 * lose out when the voice is busy.
 */
export function zombie(voice: Voice, near = 1): void {
  if (!ready() || near <= 0.05) return;
  const list = buffers[voice];
  const lim = LIMITS[voice];
  const now = ctx!.currentTime;
  if (!list?.length || playing[voice] >= lim.voices || now - lastStart[voice] < lim.gap) return;
  lastStart[voice] = now;
  playing[voice] += 1;
  const src = ctx!.createBufferSource();
  src.buffer = list[Math.floor(Math.random() * list.length)]!;
  src.playbackRate.value = 0.85 + Math.random() * 0.3;
  const gain = ctx!.createGain();
  gain.gain.value = lim.vol * Math.min(1, near);
  src.connect(gain).connect(sfxBus!);
  src.onended = () => {
    playing[voice] -= 1;
  };
  src.start();
}

/** One shot of the player's gun. Turrets and storms pass a lower volume. */
export function gunshot(kind: GunSound, vol = 1): void {
  if (!ready() || !noise) return;
  const ac = ctx!;
  const now = ac.currentTime;
  // Very fast fire blurs into one sound; keep shots at least this far apart.
  if (now - lastShot < 0.045) return;
  lastShot = now;
  const p = {
    rifle: { crack: 2600, tail: 0.09, thump: 140, body: 0.07, level: 0.5 },
    shotgun: { crack: 1200, tail: 0.22, thump: 90, body: 0.16, level: 0.75 },
    sniper: { crack: 3800, tail: 0.35, thump: 110, body: 0.12, level: 0.8 },
  }[kind];
  const jitter = 0.94 + Math.random() * 0.12;
  const out = ac.createGain();
  out.gain.value = p.level * vol;
  out.connect(sfxBus!);

  // The crack: a burst of noise through a band filter that closes as it fades.
  const src = ac.createBufferSource();
  src.buffer = noise;
  src.playbackRate.value = jitter;
  const band = ac.createBiquadFilter();
  band.type = 'lowpass';
  band.frequency.setValueAtTime(p.crack * jitter, now);
  band.frequency.exponentialRampToValueAtTime(300, now + p.tail);
  const env = ac.createGain();
  env.gain.setValueAtTime(1, now);
  env.gain.exponentialRampToValueAtTime(0.001, now + p.tail);
  src.connect(band).connect(env).connect(out);
  src.start(now, Math.random() * 0.5, p.tail + 0.02);

  // The body: a short falling tone under the crack.
  const osc = ac.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(p.thump * 1.8 * jitter, now);
  osc.frequency.exponentialRampToValueAtTime(p.thump * 0.4, now + p.body);
  const oenv = ac.createGain();
  oenv.gain.setValueAtTime(0.9, now);
  oenv.gain.exponentialRampToValueAtTime(0.001, now + p.body);
  osc.connect(oenv).connect(out);
  osc.start(now);
  osc.stop(now + p.body + 0.02);
}

/** Reload: a magazine sliding out, or the bolt racking home when `done`. */
export function reload(done: boolean): void {
  if (!ready() || !noise) return;
  const ac = ctx!;
  const now = ac.currentTime;
  const clicks = done ? [0, 0.07] : [0];
  for (const at of clicks) {
    const src = ac.createBufferSource();
    src.buffer = noise;
    const band = ac.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = done ? 2400 : 1500;
    band.Q.value = 4;
    const env = ac.createGain();
    env.gain.setValueAtTime(0.9, now + at);
    env.gain.exponentialRampToValueAtTime(0.001, now + at + 0.05);
    src.connect(band).connect(env).connect(sfxBus!);
    src.start(now + at, Math.random() * 0.5, 0.06);
  }
}

/** The player losing a heart: a dull low hit. */
export function hurt(): void {
  if (!ready()) return;
  const ac = ctx!;
  const now = ac.currentTime;
  const osc = ac.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(180, now);
  osc.frequency.exponentialRampToValueAtTime(45, now + 0.25);
  const env = ac.createGain();
  env.gain.setValueAtTime(0.7, now);
  env.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
  osc.connect(env).connect(sfxBus!);
  osc.start(now);
  osc.stop(now + 0.32);
}

/** A bright rising chime: a reward claimed. */
export function chime(): void {
  if (!ready()) return;
  const ac = ctx!;
  const now = ac.currentTime;
  [659.3, 830.6, 987.8, 1318.5].forEach((f, i) => {
    const at = now + i * 0.07;
    const osc = ac.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = f;
    const env = ac.createGain();
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(0.35, at + 0.015);
    env.gain.exponentialRampToValueAtTime(0.001, at + 0.5);
    osc.connect(env).connect(sfxBus!);
    osc.start(at);
    osc.stop(at + 0.52);
  });
}

/** A soft tick for menu buttons. */
export function tick(): void {
  if (!ready()) return;
  const ac = ctx!;
  const now = ac.currentTime;
  const osc = ac.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(900, now);
  osc.frequency.exponentialRampToValueAtTime(500, now + 0.05);
  const env = ac.createGain();
  env.gain.setValueAtTime(0.18, now);
  env.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
  osc.connect(env).connect(sfxBus!);
  osc.start(now);
  osc.stop(now + 0.08);
}

/** A lightning crack: a bright snap of noise with a short low rumble. */
let lastZap = -9;
export function zap(near = 1): void {
  if (!ready() || !noise || near <= 0.05) return;
  const ac = ctx!;
  const now = ac.currentTime;
  if (now - lastZap < 0.08) return;
  lastZap = now;
  const src = ac.createBufferSource();
  src.buffer = noise;
  const hp = ac.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 1800;
  const env = ac.createGain();
  env.gain.setValueAtTime(0.5 * Math.min(1, near), now);
  env.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
  src.connect(hp).connect(env).connect(sfxBus!);
  src.start(now, Math.random() * 0.5, 0.2);
  const osc = ac.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(90, now);
  osc.frequency.exponentialRampToValueAtTime(40, now + 0.25);
  const oenv = ac.createGain();
  oenv.gain.setValueAtTime(0.18 * Math.min(1, near), now);
  oenv.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
  osc.connect(oenv).connect(sfxBus!);
  osc.start(now);
  osc.stop(now + 0.3);
}
