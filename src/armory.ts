// The armory: cash earned from kills, the guns it buys, and how far each is upgraded. It lasts
// between runs (saved in localStorage); perks taken during a run stack on top of the gun. The
// guns themselves are data (data/guns.json, edited in the game editor).
//
// A gun has a level and 1-3 stars. Levels cost cash; each adds damage and fire rate, and every
// `specialEvery` levels the gun's own special grows. Stars cost weapon modules (dropped by elites
// and bosses, and paid for clearing a level) and raise the level cap: 100, 150, 200.
import { defs, onDefs, type GunDef, type GunStats } from './defs';

export type { GunStats } from './defs';
export type GunId = string;

/** How far one gun is upgraded. */
export interface Gear {
  level: number;
  stars: number;
}

export const MAX_STARS = 3;

/** Every gun, in armory order. */
export function guns(): GunDef[] {
  return defs.guns.guns;
}

/** A gun by id; an unknown id falls back to the first free gun. */
export function gunDef(id: GunId): GunDef {
  return guns().find((g) => g.id === id) ?? starterGun();
}

export function starterGun(): GunDef {
  return guns().find((g) => g.price === 0) ?? guns()[0]!;
}

/** Highest level a gun with `stars` stars can reach. */
export function levelCap(stars: number): number {
  const caps = defs.guns.upgrades.caps;
  return caps[Math.max(0, Math.min(caps.length, stars) - 1)] ?? 100;
}

/** Highest level of all, at full stars. */
export function maxLevel(): number {
  return levelCap(MAX_STARS);
}

/** Weapon modules to go from `stars` to `stars + 1`; Infinity at full stars. */
export function starCost(stars: number): number {
  if (stars >= MAX_STARS) return Infinity;
  return defs.guns.upgrades.starModules[stars - 1] ?? Infinity;
}

/** Cash for the next level, from `level` to `level + 1`. */
export function levelCost(gun: GunDef, level: number): number {
  const u = defs.guns.upgrades;
  const c = u.cost;
  return Math.round((c.base + c.per * level + c.sq * level * level) * (gun.price ? u.paidScale : 1));
}

/** Cash for `n` levels in a row from `level`. */
export function levelsCost(gun: GunDef, level: number, n: number): number {
  let sum = 0;
  for (let i = 0; i < n; i++) sum += levelCost(gun, level + i);
  return sum;
}

/** Times the gun's special has grown at this level and star count. */
export function specialSteps(gear: Gear): number {
  const u = defs.guns.upgrades;
  return Math.floor(gear.level / Math.max(1, u.specialEvery)) + Math.max(0, gear.stars - 1);
}

/** Levels at which something more than the usual +damage happens, up to the top cap. */
export function gunMilestones(gun: GunDef): { level: number; text: string }[] {
  const u = defs.guns.upgrades;
  const out: { level: number; text: string }[] = [];
  for (let l = u.specialEvery; l <= maxLevel(); l += u.specialEvery) out.push({ level: l, text: `${gun.special.name}: ${gun.special.desc}` });
  return out;
}

/** A gun's stats at a level and star count. */
export function gunStats(id: GunId, gear: Gear = { level: 1, stars: 1 }): GunStats {
  const gun = gunDef(id);
  const u = defs.guns.upgrades;
  const s = { ...gun.stats };
  const lv = Math.max(0, gear.level - 1);
  s.damage *= (1 + u.damagePer * lv) * (1 + u.starDamage * Math.max(0, gear.stars - 1));
  s.interval /= 1 + u.ratePer * lv;
  s[gun.special.stat] += gun.special.per * specialSteps(gear);
  return s;
}

/** Cash a kill pays, by zombie kind. */
export function bounty(kind: string): number {
  return defs.zombies.kinds.find((k) => k.id === kind)?.bounty ?? 1;
}

/** Cash for clearing a level's last stage. */
export function clearBonus(): number {
  return defs.guns.clearBonus;
}

export function moduleDrops(): { eliteChance: number; boss: number; clear: number } {
  return defs.guns.modules;
}

export interface Armory {
  cash: number;
  /** Weapon modules: spent on stars, shared by every gun. */
  modules: number;
  owned: GunId[];
  equipped: GunId;
  gear: Partial<Record<GunId, Gear>>;
}

const KEY = 'zombietown-armory';

export function freshArmory(): Armory {
  const start = starterGun().id;
  return { cash: 0, modules: 0, owned: guns().filter((g) => g.price === 0).map((g) => g.id), equipped: start, gear: {} };
}

/** Drop guns that no longer exist, give free guns, and keep the equipped one owned. */
export function tidyArmory(a: Armory): void {
  const known = new Set(guns().map((g) => g.id));
  const free = guns().filter((g) => g.price === 0).map((g) => g.id);
  a.owned = [...new Set([...free, ...a.owned.filter((id) => known.has(id))])];
  if (!a.owned.includes(a.equipped)) a.equipped = starterGun().id;
  for (const g of Object.values(a.gear)) if (g) g.level = Math.min(g.level, levelCap(g.stars));
}

const int = (v: unknown, min: number, max: number) => Math.max(min, Math.min(max, Math.floor(Number(v) || 0)));

export function loadArmory(): Armory {
  const out = freshArmory();
  if (typeof localStorage === 'undefined') return out;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as
      | (Partial<Armory> & { levels?: Record<string, Record<string, number> | undefined> })
      | null;
    if (!raw) return out;
    out.cash = int(raw.cash, 0, Number.MAX_SAFE_INTEGER);
    out.modules = int(raw.modules, 0, 1e6);
    if (Array.isArray(raw.owned)) out.owned.push(...raw.owned.filter((v): v is string => typeof v === 'string'));
    if (typeof raw.equipped === 'string') out.equipped = raw.equipped;
    for (const [id, g] of Object.entries(raw.gear ?? {})) {
      if (!g) continue;
      const stars = int(g.stars, 1, MAX_STARS);
      out.gear[id] = { stars, level: int(g.level, 1, levelCap(stars)) };
    }
    // Saves from before levels and stars had three 0-5 upgrades: each step taken is worth 4 levels.
    for (const [id, lv] of Object.entries(raw.levels ?? {})) {
      if (!lv || out.gear[id]) continue;
      const steps = Object.values(lv).reduce((s, v) => s + int(v, 0, 99), 0);
      if (steps) out.gear[id] = { stars: 1, level: Math.min(levelCap(1), 1 + steps * 4) };
    }
  } catch {
    /* a bad save starts over */
  }
  tidyArmory(out);
  return out;
}

export function saveArmory(a: Armory): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(KEY, JSON.stringify(a));
}

/** The shared armory: the game adds cash and modules to it, the armory panel spends them. */
export const armory: Armory = loadArmory();
onDefs((name) => {
  if (name === 'guns') tidyArmory(armory);
});

/** A gun's level and stars; a gun never upgraded is level 1, one star. */
export function gearOf(a: Armory, gun: GunId): Gear {
  const g = a.gear[gun];
  return g ? { level: g.level, stars: g.stars } : { level: 1, stars: 1 };
}

/** Buy a gun and equip it. False when it is owned already or too dear. */
export function buyGun(a: Armory, id: GunId): boolean {
  const gun = guns().find((g) => g.id === id);
  if (!gun || a.owned.includes(id) || a.cash < gun.price) return false;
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

/** Buy up to `n` levels on an owned gun, stopping at the cap or when the cash runs out. Levels bought. */
export function buyLevels(a: Armory, id: GunId, n = 1): number {
  if (!a.owned.includes(id)) return 0;
  const gun = gunDef(id);
  const g = gearOf(a, id);
  let bought = 0;
  while (bought < n && g.level < levelCap(g.stars)) {
    const cost = levelCost(gun, g.level);
    if (a.cash < cost) break;
    a.cash -= cost;
    g.level += 1;
    bought += 1;
  }
  if (bought) {
    a.gear[id] = g;
    saveArmory(a);
  }
  return bought;
}

/** Spend modules on the next star. Only at the current cap: a star opens more levels. */
export function buyStar(a: Armory, id: GunId): boolean {
  if (!a.owned.includes(id)) return false;
  const g = gearOf(a, id);
  const cost = starCost(g.stars);
  if (g.level < levelCap(g.stars) || a.modules < cost) return false;
  a.modules -= cost;
  g.stars += 1;
  a.gear[id] = g;
  saveArmory(a);
  return true;
}
