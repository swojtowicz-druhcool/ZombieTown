// Background music, made in Web Audio as it plays: a dark minor loop (i–VI–iv–V in D minor).
// The menu gets a slow pad and a sparse echoing arpeggio; a run adds bass, drums and a quicker
// arp, and the boss and final stages push the tempo. Levels come from settings (sound.ts).
import { musicOut } from './sound';

export type MusicMode = 'off' | 'menu' | 'game' | 'intense';

/** Chord tones as MIDI notes: Dm, Bb, Gm, A. */
const CHORDS = [
  [62, 65, 69],
  [58, 62, 65],
  [55, 58, 62],
  [57, 61, 64],
];
const BPM: Record<MusicMode, number> = { off: 80, menu: 76, game: 96, intense: 112 };
const PAD: Record<MusicMode, number> = { off: 0, menu: 0.16, game: 0.1, intense: 0.09 };

const mtof = (m: number) => 440 * 2 ** ((m - 69) / 12);

let mode: MusicMode = 'off';
let timer: ReturnType<typeof setInterval> | null = null;
let step = 0;
let nextT = 0;

interface Graph {
  ctx: AudioContext;
  noise: AudioBuffer;
  out: GainNode;
  echo: GainNode;
  padGain: GainNode;
  padFilter: BiquadFilterNode;
  padOsc: OscillatorNode[];
}
let graph: Graph | null = null;

function build(): Graph | null {
  if (graph) return graph;
  const a = musicOut();
  if (!a) return null;
  const { ctx } = a;
  const out = ctx.createGain();
  out.gain.value = 1;
  out.connect(a.bus);
  // A feedback echo the arpeggio sends into.
  const echo = ctx.createGain();
  const delay = ctx.createDelay(2);
  delay.delayTime.value = 0.42;
  const fb = ctx.createGain();
  fb.gain.value = 0.38;
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = 2200;
  echo.connect(delay).connect(tone).connect(fb).connect(delay);
  tone.connect(out);
  // The pad: detuned saws through a slowly breathing low-pass.
  const padGain = ctx.createGain();
  padGain.gain.value = 0;
  const padFilter = ctx.createBiquadFilter();
  padFilter.type = 'lowpass';
  padFilter.frequency.value = 520;
  padFilter.Q.value = 3;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.07;
  const lfoAmt = ctx.createGain();
  lfoAmt.gain.value = 260;
  lfo.connect(lfoAmt).connect(padFilter.frequency);
  lfo.start();
  padFilter.connect(padGain).connect(out);
  const padOsc = [-12, -12, -5, 0].map((shift, i) => {
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = mtof(CHORDS[0]![0]! - 12 + shift);
    o.detune.value = i % 2 ? 7 : -7;
    const g = ctx.createGain();
    g.gain.value = 0.25;
    o.connect(g).connect(padFilter);
    o.start();
    return o;
  });
  graph = { ctx, noise: a.noise, out, echo, padGain, padFilter, padOsc };
  return graph;
}

function note(g: Graph, at: number, freq: number, len: number, vol: number, type: OscillatorType, dest: AudioNode, cutoff = 3000): void {
  const o = g.ctx.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  const f = g.ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = cutoff;
  const env = g.ctx.createGain();
  env.gain.setValueAtTime(0.0001, at);
  env.gain.exponentialRampToValueAtTime(vol, at + 0.01);
  env.gain.exponentialRampToValueAtTime(0.0008, at + len);
  o.connect(f).connect(env).connect(dest);
  o.start(at);
  o.stop(at + len + 0.02);
}

function kick(g: Graph, at: number, vol: number): void {
  const o = g.ctx.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(130, at);
  o.frequency.exponentialRampToValueAtTime(42, at + 0.16);
  const env = g.ctx.createGain();
  env.gain.setValueAtTime(vol, at);
  env.gain.exponentialRampToValueAtTime(0.001, at + 0.28);
  o.connect(env).connect(g.out);
  o.start(at);
  o.stop(at + 0.3);
}

function hat(g: Graph, at: number, vol: number): void {
  const src = g.ctx.createBufferSource();
  src.buffer = g.noise;
  const hp = g.ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 7000;
  const env = g.ctx.createGain();
  env.gain.setValueAtTime(vol, at);
  env.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
  src.connect(hp).connect(env).connect(g.out);
  src.start(at, Math.random() * 0.5, 0.06);
}

/** One eighth note of the loop. */
function play(g: Graph, s: number, at: number, len: number): void {
  const beat = s % 8;
  const chord = CHORDS[Math.floor(s / 8) % CHORDS.length]!;
  const root = chord[0]!;
  if (beat === 0) {
    // Glide the pad to the new chord: two roots, a fifth below and the third.
    const target = [root - 24, root - 12, root - 5 - 12, chord[1]! - 12];
    g.padOsc.forEach((o, i) => o.frequency.setTargetAtTime(mtof(target[i]!), at, 0.25));
  }
  if (mode === 'menu') {
    if (beat % 2 === 0 && Math.random() < 0.75) {
      const n = chord[Math.floor(Math.random() * 3)]! + (Math.random() < 0.3 ? 12 : 0);
      note(g, at, mtof(n), 1.2, 0.08, 'triangle', g.echo, 1800);
      note(g, at, mtof(n), 1.2, 0.05, 'triangle', g.out, 1800);
    }
    if (beat === 0) note(g, at, mtof(root - 24), len * 7, 0.16, 'triangle', g.out, 300);
    return;
  }
  const hard = mode === 'intense';
  // Bass on a pushing rhythm.
  if (beat === 0 || beat === 3 || beat === 6 || (hard && beat === 7)) note(g, at, mtof(root - 24), len * 1.6, 0.22, 'sawtooth', g.out, hard ? 520 : 380);
  if (beat === 0 || beat === 4 || (hard && (beat === 2 || beat === 6))) kick(g, at, 0.5);
  if (beat % 2 === 1 || hard) hat(g, at, hard ? 0.06 : 0.045);
  // Arp climbing the chord.
  const arp = [0, 1, 2, 1, 0, 2, 1, 2][beat]!;
  const n = chord[arp]! + (hard && beat >= 4 ? 12 : 0);
  note(g, at, mtof(n), len * 0.9, hard ? 0.075 : 0.06, 'square', g.echo, hard ? 2400 : 1500);
  note(g, at, mtof(n), len * 0.9, 0.035, 'square', g.out, 1500);
}

function pump(): void {
  const g = build();
  if (!g || g.ctx.state !== 'running') return;
  const now = g.ctx.currentTime;
  g.padGain.gain.setTargetAtTime(PAD[mode], now, 0.8);
  if (mode === 'off') return;
  if (nextT < now) nextT = now + 0.05;
  const len = 60 / BPM[mode] / 2;
  while (nextT < now + 0.25) {
    play(g, step, nextT, len);
    nextT += len;
    step++;
  }
}

/** Switch the music; cheap to call every frame. */
export function setMusic(next: MusicMode): void {
  if (next === mode && timer) return;
  mode = next;
  if (!timer && typeof window !== 'undefined') timer = setInterval(pump, 90);
  pump();
}
