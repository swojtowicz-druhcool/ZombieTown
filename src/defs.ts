// Game definitions: guns, zombies and perks. They live in data/*.json, are bundled in as
// defaults, and are fetched again at boot so edits saved from the game editor show up without
// a rebuild. Everything here is edited in place, so modules holding a reference see changes.
import gunsJson from '../data/guns.json';
import perksJson from '../data/perks.json';
import zombiesJson from '../data/zombies.json';
import { platform } from './platform';

// ---------- Guns ----------

/** What one shot of a gun does, before perks. */
export interface GunStats {
  /** Damage of each bullet. */
  damage: number;
  /** Seconds between shots. */
  interval: number;
  /** Bullets per round fired. */
  pellets: number;
  /** Rounds in a clip; 0 for a gun that never reloads. */
  clip: number;
  /** Seconds to reload a clip. */
  reload: number;
  /** Angle the pellets fan across, in radians. */
  fan: number;
  /** Random stray of each bullet either way, in radians. */
  jitter: number;
  /** Auto-aim range, as a share of the base range. */
  range: number;
  /** Bullet speed, as a share of the base speed. */
  speed: number;
  /** Zombies a bullet passes through. */
  pierce: number;
  /** Chance for a double-damage hit. */
  crit: number;
  /** Knockback per hit, in screen pixels at zoom 1. */
  push: number;
  /** Screen shake per shot. */
  kick: number;
}

export const GUN_STAT_KEYS: (keyof GunStats)[] = ['damage', 'interval', 'pellets', 'clip', 'reload', 'fan', 'jitter', 'range', 'speed', 'pierce', 'crit', 'push', 'kick'];

export interface GunDef {
  id: string;
  name: string;
  blurb: string;
  /** Cash to buy; 0 for a gun everyone starts with. */
  price: number;
  /** Image path under /assets, or empty for none yet. */
  icon: string;
  stats: GunStats;
  /** The gun's own upgrade: every `specialEvery` levels, and each star past the first, adds `per` to `stat`. */
  special: { name: string; desc: string; stat: keyof GunStats; per: number };
}

export interface GunUpgrades {
  /** Highest level at 1, 2 and 3 stars. */
  caps: number[];
  /** Weapon modules to reach 2 stars, then 3. */
  starModules: number[];
  /** Cash for level L to L+1: base + per·L + sq·L². */
  cost: { base: number; per: number; sq: number };
  /** Levels on bought guns cost this much more. */
  paidScale: number;
  /** Damage and fire rate each level past the first adds. */
  damagePer: number;
  ratePer: number;
  /** The gun's special stat grows every this many levels. */
  specialEvery: number;
  /** Damage each star past the first adds. */
  starDamage: number;
}

export interface GunsFile {
  upgrades: GunUpgrades;
  /** Weapon modules (they buy stars): an elite's chance to drop one, a boss's drop, a level clear's. */
  modules: { eliteChance: number; boss: number; clear: number };
  clearBonus: number;
  guns: GunDef[];
}

// ---------- Zombies ----------

export type ZombieKind = 'walker' | 'runner' | 'brute' | 'elite' | 'boss';
export const ZOMBIE_KINDS: ZombieKind[] = ['walker', 'runner', 'brute', 'elite', 'boss'];

export interface ZombieDef {
  id: ZombieKind;
  name: string;
  /** Health and bite at the start of a run; both grow with time. */
  hp: number;
  /** Screen pixels per second at zoom 1. */
  speed: number;
  bite: number;
  /** Body radius in cells, for walls and crowding. */
  radius: number;
  /** Hit radius in screen pixels at zoom 1. */
  hitR: number;
  /** Sprite scale. */
  scale: number;
  /** Xp gem value dropped. */
  xp: number;
  /** Cash a kill pays. */
  bounty: number;
  color: string;
  skin: string;
  /** Regex over zombie pack look names this kind is drawn from. */
  looks: string;
  /** Seconds between special moves (elites and the boss). */
  abilityCd?: number;
  /** Steady spawns: from `after` seconds, `share` of them are this kind. Walkers fill the rest. */
  trickle?: { after: number; share: number };
}

export interface ZombiesFile {
  scaling: { hpBase: number; hpDoubleSecs: number; lateStart: number; lateHpPerSec: number; bossHp: number };
  kinds: ZombieDef[];
}

// ---------- Perks ----------

export interface BranchDef {
  id: string;
  name: string;
  color: string;
}

export interface PerkDef {
  id: string;
  name: string;
  branch: string;
  tier: number;
  icon: string;
  /** Ranks the perk can be taken; 0 for no cap. */
  max: number;
  /** Shown on cards. {key} prints a value, {key%} prints it as a percent. */
  desc: string;
  /** Numbers the perk's effect reads. Keys are fixed by the game code. */
  values: Record<string, number>;
  /** [perk id, ranks needed] */
  req?: [string, number][];
  /** Player level needed. */
  level?: number;
  capstone?: boolean;
  /** The branch's last and strongest perk: never offered at a level-up, only by the relic an elite or boss drops. */
  trunk?: boolean;
}

export interface PerksFile {
  offer: { choices: number };
  branches: BranchDef[];
  perks: PerkDef[];
}

// ---------- The registry ----------

export interface Defs {
  guns: GunsFile;
  zombies: ZombiesFile;
  perks: PerksFile;
}
export type DefName = keyof Defs;
export const DEF_NAMES: DefName[] = ['guns', 'zombies', 'perks'];

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** The bundled defaults, untouched, for "reset". */
export const DEFAULTS: Defs = {
  guns: gunsJson as unknown as GunsFile,
  zombies: zombiesJson as unknown as ZombiesFile,
  perks: perksJson as unknown as PerksFile,
};

export const defs: Defs = { guns: clone(DEFAULTS.guns), zombies: clone(DEFAULTS.zombies), perks: clone(DEFAULTS.perks) };

type Listener = (name: DefName) => void;
const listeners: Listener[] = [];

/** Run `fn` whenever a definition file changes (loaded or edited). */
export function onDefs(fn: Listener): void {
  listeners.push(fn);
}

/** Problems that would break the game, as short messages. Empty when the file is fine. */
export function checkDefs(name: DefName, data: unknown): string[] {
  const out: string[] = [];
  const d = data as Partial<Defs[DefName]> | null;
  if (!d || typeof d !== 'object') return ['not an object'];
  const num = (v: unknown, label: string) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) out.push(`${label} is not a number`);
  };
  const ids = (list: { id?: unknown }[], label: string) => {
    const seen = new Set<string>();
    for (const item of list) {
      if (typeof item.id !== 'string' || !/^[a-z0-9_-]{1,32}$/i.test(item.id)) out.push(`${label}: bad id "${String(item.id)}"`);
      else if (seen.has(item.id)) out.push(`${label}: "${item.id}" twice`);
      else seen.add(item.id);
    }
  };
  if (name === 'guns') {
    const g = d as Partial<GunsFile>;
    if (!Array.isArray(g.guns) || !g.guns.length) return ['no guns'];
    ids(g.guns, 'guns');
    if (!g.guns.some((gun) => gun.price === 0)) out.push('no free gun to start with');
    for (const gun of g.guns) {
      for (const k of GUN_STAT_KEYS) num(gun.stats?.[k], `${gun.id} ${k}`);
      if ((gun.stats?.interval ?? 0) <= 0) out.push(`${gun.id}: interval must be above 0`);
      if ((gun.stats?.pellets ?? 0) < 1) out.push(`${gun.id}: needs at least 1 pellet`);
      if ((gun.stats?.clip ?? 0) < 0 || (gun.stats?.reload ?? 0) < 0) out.push(`${gun.id}: clip and reload can't be negative`);
      if (!GUN_STAT_KEYS.includes(gun.special?.stat)) out.push(`${gun.id}: special upgrades an unknown stat`);
    }
    const u = g.upgrades;
    if (!u || !Array.isArray(u.caps) || u.caps.length !== 3) out.push('upgrades: caps needs three levels, for 1-3 stars');
    else if (!u.caps.every((c, i) => c > (u.caps[i - 1] ?? 0))) out.push('upgrades: caps must rise');
    if (!Array.isArray(u?.starModules) || u.starModules.length !== 2) out.push('upgrades: starModules needs two counts, for 2 and 3 stars');
    for (const k of ['base', 'per', 'sq'] as const) num(u?.cost?.[k], `upgrades cost ${k}`);
    for (const k of ['paidScale', 'damagePer', 'ratePer', 'specialEvery', 'starDamage'] as const) num(u?.[k], `upgrades ${k}`);
    if ((u?.specialEvery ?? 0) < 1) out.push('upgrades: specialEvery must be 1 or more');
    for (const k of ['eliteChance', 'boss', 'clear'] as const) num(g.modules?.[k], `modules ${k}`);
  } else if (name === 'zombies') {
    const z = d as Partial<ZombiesFile>;
    if (!Array.isArray(z.kinds)) return ['no kinds'];
    for (const kind of ZOMBIE_KINDS) if (!z.kinds.some((k) => k.id === kind)) out.push(`missing ${kind}`);
    for (const k of z.kinds) {
      for (const key of ['hp', 'speed', 'bite', 'radius', 'hitR', 'scale', 'xp', 'bounty'] as const) num(k[key], `${k.id} ${key}`);
      if (k.hp <= 0) out.push(`${k.id}: hp must be above 0`);
      try {
        new RegExp(k.looks);
      } catch {
        out.push(`${k.id}: looks is not a valid pattern`);
      }
    }
  } else {
    const p = d as Partial<PerksFile>;
    if (!Array.isArray(p.perks) || !Array.isArray(p.branches)) return ['no perks or branches'];
    ids(p.perks, 'perks');
    ids(p.branches, 'branches');
    const known = new Set(p.perks.map((x) => x.id));
    for (const perk of p.perks) {
      if (!p.branches.some((b) => b.id === perk.branch)) out.push(`${perk.id}: unknown branch ${perk.branch}`);
      for (const [id] of perk.req ?? []) if (!known.has(id)) out.push(`${perk.id}: needs unknown perk ${id}`);
      for (const [k, v] of Object.entries(perk.values ?? {})) num(v, `${perk.id} ${k}`);
    }
    if (!known.has('vital')) out.push('the "vital" perk fills empty offers and must exist');
  }
  return out;
}

/** Replace a definition file in memory, if it passes the checks. */
export function setDefs<N extends DefName>(name: N, data: Defs[N]): string[] {
  const problems = checkDefs(name, data);
  if (problems.length) return problems;
  (defs as unknown as Record<string, unknown>)[name] = clone(data);
  for (const fn of listeners) fn(name);
  return [];
}

/** Fetch the saved definitions, over the bundled ones. Quietly keeps the defaults offline. */
export async function loadDefs(): Promise<void> {
  if (!platform.server) return;
  await Promise.all(
    DEF_NAMES.map(async (name) => {
      try {
        const res = await fetch(`/__data?name=${name}`, { cache: 'no-store' });
        if (!res.ok) return;
        const problems = setDefs(name, (await res.json()) as never);
        if (problems.length) console.warn(`data/${name}.json ignored:`, problems);
      } catch {
        /* no server: keep the bundled copy */
      }
    }),
  );
}

/** Save a definition file through the server, into data/<name>.json. */
export async function saveDefs(name: DefName): Promise<void> {
  const res = await fetch(`/__data?name=${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(defs[name], null, 2),
  });
  if (!res.ok) throw new Error((await res.text()) || `Could not save ${name}`);
}

/** A perk's description with its values filled in. */
export function perkText(perk: Pick<PerkDef, 'desc' | 'values'>): string {
  return perk.desc.replace(/\{(\w+)(%?)\}/g, (all, key: string, pct: string) => {
    const v = perk.values[key];
    if (v === undefined) return all;
    if (pct) return `${Math.round(v * 1000) / 10}%`;
    return String(Math.round(v * 100) / 100);
  });
}
