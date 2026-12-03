// Headless balance simulator. Runs the real Game class with a bot at the controls.
//   npx esbuild scripts/balance/sim.ts --bundle --platform=node --format=esm --outfile=dist/balance-sim.mjs
//   node dist/balance-sim.mjs --runs 20 --skill average --build balanced --seed 1 > runs.jsonl
// Each line of output is one run's stats as JSON.
import { readFileSync } from 'node:fs';
import { catalog, RES } from '../../src/catalog.ts';
import { cleanTable, collision } from '../../src/collision.ts';
import { Game, input, STAGES, STAGE_LEN, type Zombie } from '../../src/game.ts';
import { HH, HW, screenDeltaToGrid, screenDist } from '../../src/iso.ts';
import { fits, inHazard, normalizeMap } from '../../src/mapdata.ts';
import type { Perk } from '../../src/perks.ts';
import type { TownMap } from '../../src/types.ts';

// ---------- seeded randomness (the game uses Math.random) ----------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- args ----------
const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i]!.replace(/^--/, ''), process.argv[i + 1] ?? '');
const RUNS = Number(args.get('runs') ?? 10);
const SKILL = (args.get('skill') ?? 'average') as SkillName;
const BUILD = args.get('build') ?? 'balanced';
const SEED = Number(args.get('seed') ?? 1);
const MAP = args.get('map') ?? 'mainstreet';
const DT = 1 / 60;
/**
 * Balance knobs for what-if runs, as JSON: --tune '{"spawn":0.6}'
 *   spawn     trickle spawn rate multiplier (1 = as shipped)
 *   cap       max zombies before the trickle pauses (80)
 *   ring      ring burst size multiplier
 *   bite      zombie contact damage multiplier
 *   hp        zombie health multiplier (elites/boss included)
 *   bossHp    extra multiplier on elite and boss health
 *   ramp      seconds for contact damage to double (80); larger = gentler
 *   xp        gem xp multiplier
 *   grace     seconds of stage 1 with a gentler trickle ramp (time scaled by 0.5)
 */
const TUNE: Record<string, number> = JSON.parse(args.get('tune') || '{}');
const tune = (k: string, d: number) => TUNE[k] ?? d;
const TUNE_LABEL = args.get('label') ?? (Object.keys(TUNE).length ? JSON.stringify(TUNE) : 'shipped');
const DEBUG = args.has('debug');
const DEBUG_FROM = Number(args.get('debug') ?? 0);

// ---------- assets ----------
const root = process.cwd() + '/';
const json = (p: string) => JSON.parse(readFileSync(root + p, 'utf8'));
const res = (p: string) => json(p)[RES] ?? {};
catalog.pairs = json('assets/tiles/tiles.json').pairs;
catalog.tiles = res('assets/tiles/tiles.json');
catalog.objects.buildings = res('assets/buildings/buildings.json');
catalog.objects.props = res('assets/props/props.json');
catalog.objects.vehicles = res('assets/vehicles/vehicles.json');
catalog.objects.camp = res('assets/camp/camp.json');
catalog.walls = res('assets/barricades/barricades.json');
catalog.decals = res('assets/decals/decals.json');
catalog.fx = res('assets/fx/fx.json');
collision.table = cleanTable(json('assets/collision.json'));
const map: TownMap = normalizeMap(json(`maps/${MAP}.json`));

// ---------- openness: how much free ground is reachable nearby (0 = dead end, 1 = wide open) ----------
const OPEN_RES = 0.5;
let openGrid: Float32Array | null = null;
let openCols = 0;
function buildOpenness(g: Game): void {
  const cols = Math.ceil(g.map.cols / OPEN_RES);
  const rows = Math.ceil(g.map.rows / OPEN_RES);
  const free = new Uint8Array(cols * rows);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++)
      free[y * cols + x] = fits((x + 0.5) * OPEN_RES, (y + 0.5) * OPEN_RES, 0.24, g.index, g.map.cols, g.map.rows) && !inHazard(g.index, (x + 0.5) * OPEN_RES, (y + 0.5) * OPEN_RES) ? 1 : 0;
  const R = 7;
  const out = new Float32Array(cols * rows);
  let max = 1;
  const seen = new Int32Array(cols * rows).fill(-1);
  const q: number[] = [];
  for (let i = 0; i < cols * rows; i++) {
    if (!free[i]) continue;
    const sx = i % cols;
    const sy = (i / cols) | 0;
    q.length = 0;
    q.push(i);
    seen[i] = i;
    let n = 0;
    for (let h = 0; h < q.length; h++) {
      const c = q[h]!;
      n++;
      const cx = c % cols;
      const cy = (c / cols) | 0;
      for (const [ddx, ddy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + ddx!;
        const ny = cy + ddy!;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        if (Math.abs(nx - sx) + Math.abs(ny - sy) > R) continue;
        const ni = ny * cols + nx;
        if (!free[ni] || seen[ni] === i) continue;
        seen[ni] = i;
        q.push(ni);
      }
    }
    out[i] = n;
    max = Math.max(max, n);
  }
  for (let i = 0; i < out.length; i++) out[i] = out[i]! / max;
  openGrid = out;
  openCols = cols;
}
function openness(gx: number, gy: number): number {
  if (!openGrid) return 1;
  const x = Math.floor(gx / OPEN_RES);
  const y = Math.floor(gy / OPEN_RES);
  return openGrid[y * openCols + x] ?? 0;
}

// ---------- bot skill ----------
type SkillName = 'novice' | 'average' | 'skilled';
interface Skill {
  /** Seconds between steering decisions (reaction time). */
  think: number;
  /** Screen px at which zombies register as a threat. */
  aware: number;
  /** Seconds of lookahead when scoring a direction. */
  look: number;
  /** Random steering noise (0..1). */
  noise: number;
  /** Chance per decision to make a plain mistake (keep going / wrong pick). */
  blunder: number;
  /** Uses dash defensively. */
  dash: boolean;
  /** How hard it goes for gems. */
  greed: number;
  /** Screen px of the crowd it keeps track of, and how much that steers it. */
  vision: number;
  flow: number;
  /** How much it cares about staying near the middle of the map. */
  center: number;
  /** How well it knows the map's dead ends. */
  mapSense: number;
}
const SKILLS: Record<SkillName, Skill> = {
  // Reacts slowly, wanders, chases gems, no dash, doesn't know the map.
  novice: { think: 0.25, aware: 300, look: 0.35, noise: 0.6, blunder: 0.12, dash: false, greed: 1.4, vision: 700, flow: 1.5, center: 0.7, mapSense: 1.5 },
  average: { think: 0.15, aware: 380, look: 0.4, noise: 0.2, blunder: 0.04, dash: true, greed: 1.0, vision: 1000, flow: 2, center: 1, mapSense: 5 },
  // Same cadence (faster re-deciding just dithers); sees more, never blunders.
  skilled: { think: 0.14, aware: 430, look: 0.45, noise: 0.08, blunder: 0, dash: true, greed: 0.9, vision: 1100, flow: 2.2, center: 1.1, mapSense: 6 },
};

// ---------- perk strategies ----------
// Weight per perk id; the bot takes the highest-weighted offer (unlisted = 1).
const BUILDS: Record<string, Record<string, number>> = {
  random: {},
  firepower: { damage: 10, crit: 8, pierce: 8, explode: 9, exec: 10, rate: 6, spread: 5, frost: 3, shatter: 4, hp: 2 },
  gunsmith: { rate: 10, spread: 10, range: 7, stop: 7, rico: 9, storm: 10, damage: 5, crit: 3, hp: 2 },
  survival: { hp: 10, regen: 9, skin: 9, leech: 8, hazmat: 6, wind: 10, damage: 4, rate: 3, vital: 0.5 },
  mobility: { speed: 10, dodge: 9, dash: 9, hitrun: 8, charge: 8, ghost: 10, skin: 5, damage: 4, rate: 4 },
  gadgets: { orbit: 10, sentry: 9, frost: 8, shatter: 8, nova: 10, crit: 6, damage: 6, rate: 4 },
  scavenger: { magnet: 9, xp: 9, lucky: 8, options: 9, medic: 8, jackpot: 10, damage: 5, rate: 5 },
  // A sensible human: early damage, a bit of health, then follows what it has.
  balanced: { damage: 9, rate: 8, spread: 7, hp: 6, crit: 6, pierce: 6, regen: 5, skin: 6, speed: 5, orbit: 6, explode: 7, rico: 6, storm: 8, exec: 7, leech: 5, dodge: 4, dash: 4, range: 4, frost: 4, sentry: 5 },
};

function pickPerk(game: Game, offer: Perk[], build: string, rng: () => number, skill: Skill): Perk {
  const w = BUILDS[build] ?? {};
  if (build === 'random' || rng() < skill.blunder) return offer[Math.floor(rng() * offer.length)]!;
  let best = offer[0]!;
  let bestS = -Infinity;
  for (const p of offer) {
    let s = w[p.id] ?? 1;
    // Everyone grabs a heal when it really matters.
    if ((p.id === 'vital' || p.id === 'hp') && game.hp < game.maxHp * 0.35) s += 20;
    if (p.capstone) s += 3;
    s += rng() * 0.5;
    if (s > bestS) {
      bestS = s;
      best = p;
    }
  }
  return best;
}

// ---------- steering ----------
const DIRS: [number, number, string[]][] = [];
{
  const keyFor = (sx: number, sy: number) => {
    const k: string[] = [];
    if (sy < -0.3) k.push('KeyW');
    if (sy > 0.3) k.push('KeyS');
    if (sx < -0.3) k.push('KeyA');
    if (sx > 0.3) k.push('KeyD');
    return k;
  };
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const x = Math.round(Math.cos(a) * 1000) / 1000;
    const y = Math.round(Math.sin(a) * 1000) / 1000;
    DIRS.push([x, y, keyFor(x, y)]);
  }
}
const KIND_THREAT: Record<Zombie['kind'], number> = { walker: 1, runner: 1.4, brute: 2.2, elite: 4, boss: 6 };

function screenOff(ax: number, ay: number, bx: number, by: number): [number, number] {
  const dx = bx - ax;
  const dy = by - ay;
  return [(dx - dy) * HW, (dx + dy) * HH];
}

class Bot {
  t = 0;
  dir = -1;
  constructor(public skill: Skill, public rng: () => number) {}

  step(g: Game, dt: number): void {
    this.t -= dt;
    if (this.t > 0) return;
    this.t = this.skill.think * (0.7 + this.rng() * 0.6);
    const p = g.player;
    const sk = this.skill;
    const speed = g.moveSpeed;
    const near = g.zombies.filter((z) => z.hp > 0 && screenDist(z.gx, z.gy, p.gx, p.gy) < sk.aware + 200);

    // Nearest gem / medkit, in screen px.
    let gem: { gx: number; gy: number } | null = null;
    let gemD = Infinity;
    for (const gm of g.gems) {
      const d = screenDist(gm.gx, gm.gy, p.gx, p.gy);
      if (d < gemD) { gemD = d; gem = gm; }
    }
    let kit: { gx: number; gy: number } | null = null;
    let kitD = Infinity;
    for (const k of g.pickups) {
      const d = screenDist(k.gx, k.gy, p.gx, p.gy);
      if (d < kitD) { kitD = d; kit = k; }
    }
    const hpFrac = g.hp / g.maxHp;

    // Long-range sense: away from the crowd, toward open ground near the middle.
    let ex = 0;
    let ey = 0;
    for (const z of g.zombies) {
      if (z.hp <= 0) continue;
      const [ox, oy] = screenOff(p.gx, p.gy, z.gx, z.gy);
      const d = Math.hypot(ox, oy) || 1;
      if (d > sk.vision) continue;
      const w = KIND_THREAT[z.kind] / Math.max(d, 80);
      ex -= (ox / d) * w;
      ey -= (oy / d) * w;
    }
    {
      const [cx, cy] = screenOff(p.gx, p.gy, g.map.cols / 2, g.map.rows / 2);
      const cd = Math.hypot(cx, cy) || 1;
      // Grows as we drift out; strong near the edge where zombies spawn.
      const pull = sk.center * (cd / 1500) ** 2;
      ex += (cx / cd) * pull;
      ey += (cy / cd) * pull;
    }
    // Unit direction and weight of every zombie in view, for the corridor check.
    const cone: [number, number, number][] = [];
    for (const z of g.zombies) {
      if (z.hp <= 0) continue;
      const [ox, oy] = screenOff(p.gx, p.gy, z.gx, z.gy);
      const d = Math.hypot(ox, oy) || 1;
      if (d > sk.vision) continue;
      cone.push([ox / d, oy / d, KIND_THREAT[z.kind] * Math.min(1, 250 / d)]);
    }
    const el = Math.hypot(ex, ey) || 1;
    ex /= el;
    ey /= el;

    let best = -1;
    let bestS = -Infinity;
    for (let i = 0; i < DIRS.length; i++) {
      const [dx, dy] = DIRS[i]!;
      let s = 0;
      let px = p.gx;
      let py = p.gy;
      let blocked = false;
      const samples = 3;
      for (let k = 1; k <= samples; k++) {
        const t = (sk.look * k) / samples;
        const step = screenDeltaToGrid(dx * speed * (sk.look / samples), dy * speed * (sk.look / samples));
        // Same wall sliding as Game.move.
        const F = (x: number, y: number) => fits(x, y, 0.24, g.index, g.map.cols, g.map.rows);
        const ox = px;
        const oy = py;
        if (F(px + step.gx, py + step.gy)) {
          px += step.gx;
          py += step.gy;
        } else {
          if (F(px + step.gx, py)) px += step.gx;
          if (F(px, py + step.gy)) py += step.gy;
        }
        const moved = screenDist(ox, oy, px, py) / (speed * (sk.look / samples));
        if (moved < 0.35) {
          blocked = true;
          break;
        }
        for (const z of near) {
          // Zombies step toward where we are now.
          const [ox, oy] = screenOff(z.gx, z.gy, p.gx, p.gy);
          const ol = Math.hypot(ox, oy) || 1;
          const zs = z.speed * ((z.rush ?? 0) > 0 ? 3 : 1) * (z.slow ? 1 - (z.slowAmt ?? 0) : 1);
          const zgrid = screenDeltaToGrid((ox / ol) * zs * t, (oy / ol) * zs * t);
          const zx = z.gx + zgrid.gx;
          const zy = z.gy + zgrid.gy;
          const d = screenDist(zx, zy, px, py) - z.hitR - 14;
          if (d < sk.aware) {
            const f = Math.max(0, 1 - d / sk.aware);
            s -= KIND_THREAT[z.kind] * f * f * (d < 30 ? 6 : 1);
          }
        }
        if (!g.rank('hazmat') && inHazard(g.index, px, py)) s -= 8;
        s -= (1 - openness(px, py)) ** 2 * sk.mapSense;
      }
      if (blocked) s -= 25;
      // Stay off the map edges and out of corners.
      const cx = g.map.cols / 2;
      const cy = g.map.rows / 2;
      const edge = Math.min(px, py, g.map.cols - px, g.map.rows - py);
      if (edge < 4) s -= (4 - edge) * 2 * sk.center;
      void cx; void cy;
      s += (dx * ex + dy * ey) * sk.flow * 0.5;
      // How crowded is the way ahead? Finds the gaps in a closing ring.
      let crowd = 0;
      for (const c of cone) {
        const cos = dx * c[0] + dy * c[1];
        if (cos < 0.8) continue;
        crowd += c[2] * (cos - 0.8) * 5;
      }
      s -= crowd * sk.flow;
      // Gems and medkits.
      if (gem && gemD < 900) {
        const after = screenDist(gem.gx, gem.gy, px, py);
        s += ((gemD - after) / 200) * sk.greed;
      }
      if (kit && kitD < 1200 && hpFrac < 0.75) {
        const after = screenDist(kit.gx, kit.gy, px, py);
        s += ((kitD - after) / 150) * (1 - hpFrac) * 4;
      }
      // Commit to a heading a little, and jitter.
      if (i === this.dir) s += 0.3;
      s += (this.rng() - 0.5) * sk.noise * 2;
      if (s > bestS) { bestS = s; best = i; }
    }
    if (this.rng() < sk.blunder && this.dir >= 0) best = this.dir;
    this.dir = best;
    input.keys.clear();
    for (const k of DIRS[best]![2]) input.keys.add(k);

    // Dash out when something is on us.
    if (sk.dash && g.rank('dash') && g.dashCd <= 0) {
      const close = near.some((z) => {
        const d = screenDist(z.gx, z.gy, p.gx, p.gy) - z.hitR;
        return d < 40 || ((z.rush ?? 0) > 0 && d < 180);
      });
      if (close) input.dash = true;
    }
  }
}

// ---------- instrumentation ----------
type Ctx = string;
interface RunStats {
  tune: string;
  skill: string;
  build: string;
  seed: number;
  win: boolean;
  time: number;
  stage: number;
  level: number;
  kills: number;
  killsByKind: Record<string, number>;
  dealtBySource: Record<string, number>;
  takenBySource: Record<string, number>;
  /** Damage taken by where the zombie came from: trickle, ring, summon, elite, boss, spikes. */
  takenByOrigin: Record<string, number>;
  /** Taken by origin, per stage. */
  stageOrigin: Record<string, number>[];
  healBySource: Record<string, number>;
  perks: Record<string, number>;
  picks: string[];
  /** Per stage: hp at stage end, damage in/out, kills, level, min hp. */
  stages: { hpEnd: number; maxHp: number; minHp: number; taken: number; dealt: number; kills: number; level: number; zombiesPeak: number }[];
  /** Seconds the elites/boss lived (null if never died). */
  eliteTTK: number[];
  bossTTK: number | null;
  bossAliveAtStage7: boolean;
  windUsed: boolean;
  peakZombies: number;
  xp: number;
  /** HP sampled every 5s. */
  hpTrace: number[];
  deathCause: string | null;
}

function instrument(g: Game, st: RunStats): { cur: () => RunStats['stages'][number] } {
  const anyG = g as unknown as Record<string, unknown>;
  const ctx: Ctx[] = [];
  const top = () => ctx[ctx.length - 1] ?? 'other';
  const wrap = (name: string, label: string | ((...a: unknown[]) => string)) => {
    const orig = anyG[name] as (...a: unknown[]) => unknown;
    anyG[name] = function (this: Game, ...a: unknown[]) {
      ctx.push(typeof label === 'string' ? label : label(...a));
      try {
        return orig.apply(this, a);
      } finally {
        ctx.pop();
      }
    };
  };
  const add = (rec: Record<string, number>, k: string, v: number) => (rec[k] = (rec[k] ?? 0) + v);

  // Contexts for heals / damage.
  wrap('tickPerks', 'perk');
  wrap('movePlayer', 'charge');
  wrap('hazards', 'hazard');
  wrap('kill', 'kill');
  wrap('updateDrops', 'pickup');
  wrap('choose', (perk) => `perk:${(perk as Perk).id}`);
  wrap('checkDeath', 'wind');
  wrap('explode', 'explode');
  wrap('bulletHit', (b) => (b as { src?: string }).src ?? 'gun');
  wrap('shoot', 'gun');

  // Tag bullets by who fired them.
  const mk = anyG.makeBullet as (...a: unknown[]) => { src?: string };
  anyG.makeBullet = function (this: Game, from: unknown, ang: number, kind = 'shot', life?: number) {
    const b = life === undefined ? mk.call(this, from, ang, kind) : mk.call(this, from, ang, kind, life);
    if (kind === 'shard') b.src = 'shatter';
    else if (from !== g.player) b.src = 'sentry';
    else if (top() === 'perk') b.src = 'storm';
    else b.src = 'gun';
    return b;
  };

  let stage = () => st.stages[g.stage]!;
  // Damage dealt.
  const dmg = anyG.damage as (z: Zombie, amount: number) => void;
  anyG.damage = function (this: Game, z: Zombie, amount: number) {
    if (z.hp > 0) {
      let src = top();
      if (src === 'perk') src = 'buzzsaw';
      if (src === 'hazard') src = 'spikes';
      if (src === 'other') src = 'misc';
      if (this.rank('exec') && amount === z.hp + 1 && z.executed) src = 'executioner';
      const v = Math.min(amount, z.hp);
      add(st.dealtBySource, src, v);
      stage().dealt += v;
    }
    dmg.call(this, z, amount);
  };
  const spawnOne = anyG.spawnOne as () => void;
  anyG.spawnOne = function (this: Game) {
    const n = g.zombies.length;
    spawnOne.call(this);
    for (let i = n; i < g.zombies.length; i++) (g.zombies[i] as Zombie & { origin?: string }).origin = 'trickle';
  };
  const kill = anyG.kill as (z: Zombie) => void;
  anyG.kill = function (this: Game, z: Zombie) {
    if (z.hp >= -50) {
      add(st.killsByKind, z.kind, 1);
      stage().kills += 1;
      const born = (z as Zombie & { born?: number }).born;
      if (born !== undefined) {
        if (z.kind === 'elite') st.eliteTTK.push(g.time - born);
        if (z.kind === 'boss') st.bossTTK = g.time - born;
      }
    }
    kill.call(this, z);
  };

  // Damage taken, by zombie kind. hurtPlayer gets bite*dt*cap; match it to a touching zombie.
  const hurt = anyG.hurtPlayer as (a: number) => void;
  let frame = -1;
  const used = new Set<Zombie>();
  anyG.hurtPlayer = function (this: Game, amount: number) {
    if (frame !== simFrame) { frame = simFrame; used.clear(); }
    const cap = Math.min(1 + g.time / 80, 2.2);
    let kind = 'unknown';
    let origin = 'unknown';
    for (const z of g.zombies) {
      if (used.has(z)) continue;
      if (Math.abs(z.bite * DT * cap - amount) > 1e-9) continue;
      if (screenDist(z.gx, z.gy, g.player.gx, g.player.gy) >= z.hitR + 14 * 2) continue;
      used.add(z);
      kind = z.kind;
      origin = (z as Zombie & { origin?: string }).origin ?? (z.wave !== undefined ? 'ring' : z.kind === 'elite' || z.kind === 'boss' ? z.kind : 'summon');
      break;
    }
    const before = g.hp;
    hurt.call(this, amount);
    const lost = before - g.hp;
    if (lost > 0) {
      add(st.takenBySource, kind, lost);
      add(st.takenByOrigin, origin, lost);
      add(st.stageOrigin[g.stage]!, origin, lost);
      stage().taken += lost;
      lastHit = kind;
    }
  };

  // Heals and spike damage, via the hp field.
  let hp = g.hp;
  Object.defineProperty(g, 'hp', {
    get: () => hp,
    set: (v: number) => {
      const d = v - hp;
      const c = top();
      if (d > 0) {
        const src = c === 'perk' ? 'regen' : c === 'kill' ? 'lifesteal' : c === 'pickup' ? 'medkit' : c.startsWith('perk:') ? c.slice(5) : c === 'wind' ? 'second wind' : c;
        add(st.healBySource, src, d);
      } else if (d < 0 && c === 'hazard') {
        add(st.takenBySource, 'spikes', -d);
        add(st.takenByOrigin, 'spikes', -d);
        add(st.stageOrigin[g.stage]!, 'spikes', -d);
        stage().taken += -d;
        lastHit = 'spikes';
      }
      hp = v;
      const s = st.stages[g.stage];
      if (s) s.minHp = Math.min(s.minHp, v);
    },
  });

  // Note spawn times for elites and the boss.
  const zs: Zombie[] = g.zombies;
  const origPush = zs.push;
  void origPush;
  return { cur: () => stage() };
}

function applyTune(g: Game): void {
  const anyG = g as unknown as Record<string, unknown>;
  g.dev.xpMul = tune('xp', 1);
  if ('spawn' in TUNE || 'cap' in TUNE || 'grace' in TUNE) {
    const mul = tune('spawn', 1);
    const cap = tune('cap', 80);
    const grace = tune('grace', 0);
    // Game.spawn with the knobs applied.
    anyG.spawn = function (this: Game, dt: number) {
      const self = this as unknown as { spawnCd: number; spawnOne: () => void };
      self.spawnCd -= dt;
      if (self.spawnCd > 0 || this.zombies.length > cap) return;
      const ease = this.stageInfo.type === 'wave' ? 1.8 : this.stageInfo.type === 'boss' ? 1.4 : 1;
      const t = this.time < grace ? this.time * 0.5 : this.time - grace * 0.5;
      self.spawnCd = (Math.max(0.28, 1.15 - t / 70) * ease) / mul;
      const count = 1 + Math.floor(t / 45);
      for (let n = 0; n < count; n++) self.spawnOne();
    };
  }
  if ('ring' in TUNE) {
    const rb = anyG.ringBurst as (n: number) => void;
    anyG.ringBurst = function (this: Game, n: number) {
      rb.call(this, Math.round(n * tune('ring', 1)));
    };
  }
  if ('ramp' in TUNE) {
    const hurt = anyG.hurtPlayer as (a: number) => void;
    anyG.hurtPlayer = function (this: Game, a: number) {
      const k = Math.min(1 + this.time / tune('ramp', 80), 2.2) / Math.min(1 + this.time / 80, 2.2);
      hurt.call(this, a * k);
    };
  }
}

/** Per-zombie knobs, applied the first frame we see a zombie. */
function tuneZombie(z: Zombie): void {
  const big = z.kind === 'elite' || z.kind === 'boss';
  const m = tune('hp', 1) * (big ? tune('bossHp', 1) : 1);
  z.hp *= m;
  z.maxHp *= m;
  z.bite *= tune('bite', 1);
}

let simFrame = 0;
let lastHit = 'unknown';

function runOne(seed: number): RunStats {
  const rng = mulberry32(seed * 7919 + 13);
  Math.random = mulberry32(seed);
  input.keys.clear();
  input.dash = false;
  const g = new Game(map);
  g.dev = { god: false, xpMul: 1, oneShot: false, stats: false };
  g.restart();
  g.viewW = 1280;
  g.viewH = 720;
  const skill = { ...SKILLS[SKILL], ...(JSON.parse(args.get('skillx') || '{}') as Partial<Skill>) };
  const bot = new Bot(skill, rng);
  const st: RunStats = {
    skill: SKILL, build: BUILD, seed, tune: TUNE_LABEL, win: false, time: 0, stage: 0, level: 1, kills: 0,
    killsByKind: {}, dealtBySource: {}, takenBySource: {}, takenByOrigin: {}, stageOrigin: STAGES.map(() => ({})), healBySource: {}, perks: {}, picks: [],
    stages: STAGES.map(() => ({ hpEnd: 0, maxHp: 0, minHp: Infinity, taken: 0, dealt: 0, kills: 0, level: 0, zombiesPeak: 0 })),
    eliteTTK: [], bossTTK: null, bossAliveAtStage7: false, windUsed: false, peakZombies: 0, xp: 0, hpTrace: [], deathCause: null,
  };
  instrument(g, st);
  applyTune(g);
  if (!openGrid) buildOpenness(g);
  lastHit = 'unknown';
  let lastStage = 0;
  let nextTrace = 0;
  const seen = new WeakSet<Zombie>();
  const tuned = 'hp' in TUNE || 'bossHp' in TUNE || 'bite' in TUNE;
  const LIMIT = STAGES.length * STAGE_LEN + 5;
  while (!g.over && !g.cleared && g.time < LIMIT) {
    simFrame++;
    if (g.offer) {
      const p = pickPerk(g, g.offer, BUILD, rng, skill);
      st.picks.push(p.id);
      g.choose(p);
      continue;
    }
    bot.step(g, DT);
    g.update(DT);
    if (DEBUG && g.time > DEBUG_FROM && g.time < DEBUG_FROM + 8 && simFrame % 6 === 0) {
      const p = g.player;
      const ring = [0, 0, 0, 0, 0, 0, 0, 0];
      let n100 = 0, n250 = 0, n500 = 0, n900 = 0;
      for (const z of g.zombies) {
        const d = screenDist(z.gx, z.gy, p.gx, p.gy);
        if (d < 100) n100++; else if (d < 250) n250++; else if (d < 500) n500++; else if (d < 900) n900++;
        if (d < 500) {
          const [ox, oy] = screenOff(p.gx, p.gy, z.gx, z.gy);
          ring[((Math.round(Math.atan2(oy, ox) / (Math.PI / 4)) % 8) + 8) % 8]!++;
        }
      }
      process.stderr.write(`t=${g.time.toFixed(1)} hp=${g.hp.toFixed(0)} pos=${p.gx.toFixed(1)},${p.gy.toFixed(1)} dir=${bot.dir} keys=${[...input.keys].join('')} z<100:${n100} <250:${n250} <500:${n500} <900:${n900} total=${g.zombies.length} sectors(E,SE,S,SW,W,NW,N,NE)<500=${ring.join(',')}\n`);
    }
    for (const z of g.zombies) {
      if (seen.has(z)) continue;
      seen.add(z);
      if (z.kind === 'elite' || z.kind === 'boss') (z as Zombie & { born?: number }).born = g.time;
      if (tuned) tuneZombie(z);
    }
    const s = st.stages[g.stage]!;
    s.zombiesPeak = Math.max(s.zombiesPeak, g.zombies.length);
    if (g.stage !== lastStage) {
      const prev = st.stages[lastStage]!;
      prev.hpEnd = g.hp;
      prev.maxHp = g.maxHp;
      prev.level = g.level;
      if (g.stage === 6) st.bossAliveAtStage7 = g.zombies.some((z) => z.kind === 'boss' && z.hp > 0);
      lastStage = g.stage;
    }
    if (g.time >= nextTrace) {
      st.hpTrace.push(Math.round(g.hp));
      nextTrace += 5;
    }
  }
  const last = st.stages[g.stage]!;
  last.hpEnd = Math.max(0, g.hp);
  last.maxHp = g.maxHp;
  last.level = g.level;
  st.win = g.cleared;
  st.time = Math.round(g.time * 10) / 10;
  st.stage = g.stage;
  st.level = g.level;
  st.kills = g.kills;
  st.perks = { ...g.ranks };
  st.windUsed = g.windUsed;
  st.peakZombies = g.peakZombies;
  st.xp = Math.round(g.xpGained);
  st.deathCause = g.over ? lastHit : null;
  st.stages = st.stages.slice(0, g.stage + 1).map((s) => ({ ...s, minHp: Math.round(Math.max(0, Number.isFinite(s.minHp) ? s.minHp : s.hpEnd)), hpEnd: Math.round(s.hpEnd), taken: Math.round(s.taken), dealt: Math.round(s.dealt) }));
  const round = (r: Record<string, number>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.round(v)]));
  st.dealtBySource = round(st.dealtBySource);
  st.takenBySource = round(st.takenBySource);
  st.takenByOrigin = round(st.takenByOrigin);
  st.stageOrigin = st.stageOrigin.slice(0, g.stage + 1).map(round);
  st.healBySource = round(st.healBySource);
  st.eliteTTK = st.eliteTTK.map((t) => Math.round(t * 10) / 10);
  if (st.bossTTK !== null) st.bossTTK = Math.round(st.bossTTK * 10) / 10;
  return st;
}

for (let r = 0; r < RUNS; r++) {
  const t0 = Date.now();
  const st = runOne(SEED + r);
  process.stdout.write(JSON.stringify(st) + '\n');
  process.stderr.write(`${SKILL}/${BUILD} #${SEED + r}: ${st.win ? 'WIN ' : 'LOSS'} t=${st.time}s stage=${st.stage + 1} lvl=${st.level} kills=${st.kills} (${Date.now() - t0}ms)\n`);
}
