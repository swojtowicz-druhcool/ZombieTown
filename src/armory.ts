// The armory: cash earned from kills, the guns it buys, and their upgrades. It lasts between
// runs (saved in localStorage); perks taken during a run stack on top of the gun. The guns
// themselves are data (data/guns.json, edited in the game editor).
import { defs, onDefs, type GunDef, type GunStats } from './defs';

export type { GunStats } from './defs';
export type GunId = string;
export type UpgradeId = 'damage' | 'rate' | 'special';

export interface Upgrade {
  id: UpgradeId;
  name: string;
  /** What one level does. */
  desc: string;
}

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

export function maxUpgrade(): number {
  return defs.guns.upgrades.max;
}

/** The three upgrades of a gun, with its own special filled in. */
export function upgradesOf(gun: GunDef): Upgrade[] {
  const u = defs.guns.upgrades;
  return [
    { id: 'damage', name: 'Damage', desc: `+${Math.round(u.damagePer * 100)}% damage` },
    { id: 'rate', name: 'Fire rate', desc: `Shoot ${Math.round(u.ratePer * 100)}% faster` },
    { id: 'special', name: gun.special.name, desc: gun.special.desc },
  ];
}

/** Cash for the next level of an upgrade, from `level` to `level + 1`; Infinity past the max. */
export function upgradeCost(gun: GunDef, level: number): number {
  const u = defs.guns.upgrades;
  if (level >= u.max) return Infinity;
  const base = u.costs[level] ?? u.costs[u.costs.length - 1] ?? Infinity;
  return Math.round(base * (gun.price ? u.paidScale : 1));
}

/** A gun's stats with its upgrade levels applied. */
export function gunStats(id: GunId, levels: Partial<Record<UpgradeId, number>> = {}): GunStats {
  const gun = gunDef(id);
  const u = defs.guns.upgrades;
  const s = { ...gun.stats };
  s.damage *= 1 + u.damagePer * (levels.damage ?? 0);
  s.interval /= 1 + u.ratePer * (levels.rate ?? 0);
  s[gun.special.stat] += gun.special.per * (levels.special ?? 0);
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

export interface Armory {
  cash: number;
  owned: GunId[];
  equipped: GunId;
  levels: Partial<Record<GunId, Partial<Record<UpgradeId, number>>>>;
}

const KEY = 'zombietown-armory';

export function freshArmory(): Armory {
  const start = starterGun().id;
  return { cash: 0, owned: guns().filter((g) => g.price === 0).map((g) => g.id), equipped: start, levels: {} };
}

/** Drop guns that no longer exist, give free guns, and keep the equipped one owned. */
export function tidyArmory(a: Armory): void {
  const known = new Set(guns().map((g) => g.id));
  const free = guns().filter((g) => g.price === 0).map((g) => g.id);
  a.owned = [...new Set([...free, ...a.owned.filter((id) => known.has(id))])];
  if (!a.owned.includes(a.equipped)) a.equipped = starterGun().id;
}

export function loadArmory(): Armory {
  const out = freshArmory();
  if (typeof localStorage === 'undefined') return out;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Armory> | null;
    if (!raw) return out;
    out.cash = Math.max(0, Math.floor(Number(raw.cash) || 0));
    if (Array.isArray(raw.owned)) out.owned.push(...raw.owned.filter((v): v is string => typeof v === 'string'));
    if (typeof raw.equipped === 'string') out.equipped = raw.equipped;
    for (const [id, lv] of Object.entries(raw.levels ?? {})) {
      if (!lv) continue;
      const clean: Partial<Record<UpgradeId, number>> = {};
      for (const u of ['damage', 'rate', 'special'] as const) clean[u] = Math.max(0, Math.floor(Number(lv[u]) || 0));
      out.levels[id] = clean;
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

/** The shared armory: the game adds cash to it, the armory panel spends it. */
export const armory: Armory = loadArmory();
onDefs((name) => {
  if (name === 'guns') tidyArmory(armory);
});

export function levelOf(a: Armory, gun: GunId, up: UpgradeId): number {
  return Math.min(maxUpgrade(), a.levels[gun]?.[up] ?? 0);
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

/** Buy the next level of an upgrade on an owned gun. */
export function buyUpgrade(a: Armory, id: GunId, up: UpgradeId): boolean {
  const level = levelOf(a, id, up);
  const cost = upgradeCost(gunDef(id), level);
  if (!a.owned.includes(id) || level >= maxUpgrade() || a.cash < cost) return false;
  a.cash -= cost;
  (a.levels[id] ??= {})[up] = level + 1;
  saveArmory(a);
  return true;
}
