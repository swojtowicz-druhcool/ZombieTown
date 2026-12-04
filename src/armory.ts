// The armory: cash earned from kills, the guns it buys, and their upgrades. It lasts between
// runs (saved in localStorage); perks taken during a run stack on top of the gun.

export type GunId = 'ar' | 'shotgun' | 'sniper';
export type UpgradeId = 'damage' | 'rate' | 'special';

/** What one shot of a gun does, before perks. */
export interface GunStats {
  /** Damage of each bullet. */
  damage: number;
  /** Seconds between shots. */
  interval: number;
  /** Bullets per shot. */
  pellets: number;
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

export interface Upgrade {
  id: UpgradeId;
  name: string;
  /** What one level does. */
  desc: string;
}

export interface Gun {
  id: GunId;
  name: string;
  blurb: string;
  /** Cash to buy; 0 for the gun you start with. */
  price: number;
  base: GunStats;
  /** The gun's own upgrade (the other two are damage and fire rate). */
  special: Upgrade & { apply: (s: GunStats, level: number) => void };
}

export const MAX_UPGRADE = 5;

export const GUNS: Gun[] = [
  {
    id: 'ar',
    name: 'Assault rifle',
    blurb: 'Fast and steady. Sprays a crowd down.',
    price: 0,
    base: { damage: 0.5, interval: 0.2, pellets: 1, fan: 0, jitter: 0.04, range: 1, speed: 1, pierce: 0, crit: 0, push: 0, kick: 0 },
    special: { id: 'special', name: 'Hot rounds', desc: '+6% crit chance', apply: (s, l) => { s.crit += 0.06 * l; } },
  },
  {
    id: 'shotgun',
    name: 'Shotgun',
    blurb: 'Short reach, a wall of pellets, knocks them back.',
    price: 400,
    base: { damage: 0.8, interval: 0.68, pellets: 5, fan: 0.5, jitter: 0.05, range: 0.85, speed: 0.9, pierce: 0, crit: 0, push: 6, kick: 3 },
    special: { id: 'special', name: 'Buckshot', desc: '+1 pellet per shot', apply: (s, l) => { s.pellets += l; } },
  },
  {
    id: 'sniper',
    name: 'Sniper rifle',
    blurb: 'Slow, long reach, one shot goes through a line of them.',
    price: 650,
    base: { damage: 3.5, interval: 0.85, pellets: 1, fan: 0, jitter: 0, range: 1.35, speed: 1.6, pierce: 3, crit: 0.1, push: 4, kick: 2 },
    special: { id: 'special', name: 'Penetrator', desc: 'Shots pass through 1 more zombie', apply: (s, l) => { s.pierce += l; } },
  },
];

export const GUN: Record<GunId, Gun> = Object.fromEntries(GUNS.map((g) => [g.id, g])) as Record<GunId, Gun>;

export const UPGRADES: Upgrade[] = [
  { id: 'damage', name: 'Damage', desc: '+20% damage' },
  { id: 'rate', name: 'Fire rate', desc: 'Shoot 10% faster' },
  { id: 'special', name: '', desc: '' },
];

/** The upgrades of a gun, with its own special filled in. */
export function upgradesOf(gun: Gun): Upgrade[] {
  return UPGRADES.map((u) => (u.id === 'special' ? gun.special : u));
}

/** Cash for the next level of an upgrade, from `level` to `level + 1`. */
export function upgradeCost(gun: Gun, level: number): number {
  const scale = gun.price ? 1.25 : 1;
  return Math.round(([60, 120, 200, 320, 480][level] ?? Infinity) * scale);
}

/** A gun's stats with its upgrade levels applied. */
export function gunStats(id: GunId, levels: Partial<Record<UpgradeId, number>> = {}): GunStats {
  const gun = GUN[id];
  const s = { ...gun.base };
  s.damage *= 1 + 0.2 * (levels.damage ?? 0);
  s.interval /= 1 + 0.1 * (levels.rate ?? 0);
  gun.special.apply(s, levels.special ?? 0);
  return s;
}

/** Cash a kill pays, by zombie kind. */
export const BOUNTY: Record<string, number> = { walker: 1, runner: 1, brute: 4, elite: 20, boss: 75 };
/** Cash for clearing a level's last stage. */
export const CLEAR_BONUS = 250;

export interface Armory {
  cash: number;
  owned: GunId[];
  equipped: GunId;
  levels: Partial<Record<GunId, Partial<Record<UpgradeId, number>>>>;
}

const KEY = 'zombietown-armory';

const fresh = (): Armory => ({ cash: 0, owned: ['ar'], equipped: 'ar', levels: {} });

const isGun = (v: unknown): v is GunId => typeof v === 'string' && v in GUN;

export function loadArmory(): Armory {
  const out = fresh();
  if (typeof localStorage === 'undefined') return out;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Armory> | null;
    if (!raw) return out;
    out.cash = Math.max(0, Math.floor(Number(raw.cash) || 0));
    if (Array.isArray(raw.owned)) out.owned = [...new Set(['ar' as GunId, ...raw.owned.filter(isGun)])];
    if (isGun(raw.equipped) && out.owned.includes(raw.equipped)) out.equipped = raw.equipped;
    for (const gun of GUNS) {
      const lv = raw.levels?.[gun.id];
      if (!lv) continue;
      const clean: Partial<Record<UpgradeId, number>> = {};
      for (const u of UPGRADES) clean[u.id] = Math.min(MAX_UPGRADE, Math.max(0, Math.floor(Number(lv[u.id]) || 0)));
      out.levels[gun.id] = clean;
    }
  } catch {
    /* a bad save starts over */
  }
  return out;
}

export function saveArmory(a: Armory): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(KEY, JSON.stringify(a));
}

/** The shared armory: the game adds cash to it, the armory panel spends it. */
export const armory: Armory = loadArmory();

export function levelOf(a: Armory, gun: GunId, up: UpgradeId): number {
  return a.levels[gun]?.[up] ?? 0;
}

/** Buy a gun and equip it. False when it is owned already or too dear. */
export function buyGun(a: Armory, id: GunId): boolean {
  const gun = GUN[id];
  if (a.owned.includes(id) || a.cash < gun.price) return false;
  a.cash -= gun.price;
  a.owned.push(id);
  a.equipped = id;
  saveArmory(a);
  return true;
}

export function equipGun(a: Armory, id: GunId): boolean {
  if (!a.owned.includes(id)) return false;
  a.equipped = id;
  saveArmory(a);
  return true;
}

/** Buy the next level of an upgrade on an owned gun. */
export function buyUpgrade(a: Armory, id: GunId, up: UpgradeId): boolean {
  const level = levelOf(a, id, up);
  const cost = upgradeCost(GUN[id], level);
  if (!a.owned.includes(id) || level >= MAX_UPGRADE || a.cash < cost) return false;
  a.cash -= cost;
  (a.levels[id] ??= {})[up] = level + 1;
  saveArmory(a);
  return true;
}
