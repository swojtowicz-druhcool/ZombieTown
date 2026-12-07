// The survivor: the player's own level, bought with xp banked from every run. Each level adds
// base attack; every tenth level unlocks a feat, a lasting trick that works in every run. Saved
// in localStorage beside the armory.

export const MAX_LEVEL = 100;
/** Bullet damage each level past the first adds. */
export const ATTACK_PER_LEVEL = 0.015;

export interface Feat {
  id: string;
  level: number;
  name: string;
  /** perkIcons key. */
  icon: string;
  desc: string;
}

/** One feat per ten levels. The game reads them with `hasFeat`. */
export const FEATS: Feat[] = [
  { id: 'frostbite', level: 10, name: 'Frostbite', icon: 'snow', desc: 'Every bullet hit has a 20% chance to freeze the zombie solid for 0.8s (bosses are only slowed)' },
  { id: 'tough', level: 20, name: 'Thick hide', icon: 'heart', desc: 'Start every run with +1 heart' },
  { id: 'scavenger', level: 30, name: 'Scavenger', icon: 'coin', desc: 'Kills pay 25% more cash' },
  { id: 'ignite', level: 40, name: 'Incendiary', icon: 'burst', desc: 'Hits have a 15% chance to set a zombie alight: it burns for 40% of the hit each second for 3s' },
  { id: 'aegis', level: 50, name: 'Aegis', icon: 'shield', desc: 'A shield absorbs one hit. Once broken, it comes back after 60s' },
  { id: 'chain', level: 60, name: 'Arc rounds', icon: 'bolt', desc: 'Hits have a 12% chance to arc to a nearby zombie for 60% damage' },
  { id: 'hands', level: 70, name: 'Quick hands', icon: 'mag', desc: 'Reload 30% faster' },
  { id: 'veteran', level: 80, name: 'Veteran', icon: 'crown', desc: 'Gain 30% more xp from gems' },
  { id: 'corpse', level: 90, name: 'Corpse blast', icon: 'nova', desc: 'Kills have a 20% chance to burst, hurting zombies nearby for 1.5× a bullet' },
  { id: 'laststand', level: 100, name: 'Last stand', icon: 'phoenix', desc: 'On your last heart, every bullet deals double damage' },
];

/** Tuning the game reads for feats. */
export const FEAT_VALUES = {
  frostbite: { chance: 0.2, time: 0.8, bossSlow: 0.5 },
  tough: { hearts: 1 },
  scavenger: { cash: 1.25 },
  ignite: { chance: 0.15, share: 0.4, time: 3 },
  aegis: { cd: 60 },
  chain: { chance: 0.12, share: 0.6, reach: 140 },
  hands: { faster: 0.3 },
  veteran: { xp: 1.3 },
  corpse: { chance: 0.2, mult: 1.5, radius: 70 },
  laststand: { mult: 2 },
} as const;

export interface Survivor {
  level: number;
  /** Xp banked from runs, not yet spent on levels. */
  xp: number;
  /** All xp ever banked, for the record. */
  lifetime: number;
}

const KEY = 'zombietown-survivor';

/** Xp for the next level, from `level` to `level + 1`. */
export function xpCost(level: number): number {
  return 60 + 12 * level;
}

/** Bullet damage multiplier from the survivor's level. */
export function attackMul(level: number): number {
  return 1 + ATTACK_PER_LEVEL * Math.max(0, level - 1);
}

export function loadSurvivor(): Survivor {
  const out: Survivor = { level: 1, xp: 0, lifetime: 0 };
  if (typeof localStorage === 'undefined') return out;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Survivor> | null;
    if (!raw) return out;
    out.level = Math.max(1, Math.min(MAX_LEVEL, Math.floor(Number(raw.level) || 1)));
    out.xp = Math.max(0, Math.floor(Number(raw.xp) || 0));
    out.lifetime = Math.max(out.xp, Math.floor(Number(raw.lifetime) || 0));
  } catch {
    /* a bad save starts over */
  }
  return out;
}

export function saveSurvivor(s: Survivor): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(KEY, JSON.stringify(s));
}

export const survivor: Survivor = loadSurvivor();

/** Bank xp from a run. Not saved here: the game saves now and then. */
export function bankXp(s: Survivor, xp: number): void {
  s.xp += xp;
  s.lifetime += xp;
}

/** Buy up to `n` levels with banked xp. Levels bought. */
export function buyLevel(s: Survivor, n = 1): number {
  let bought = 0;
  while (bought < n && s.level < MAX_LEVEL && s.xp >= xpCost(s.level)) {
    s.xp -= xpCost(s.level);
    s.level += 1;
    bought += 1;
  }
  if (bought) saveSurvivor(s);
  return bought;
}

/** True when the survivor's level has unlocked feat `id`. */
export function hasFeat(id: keyof typeof FEAT_VALUES, s: Survivor = survivor): boolean {
  const f = FEATS.find((x) => x.id === id);
  return !!f && s.level >= f.level;
}

/** The next feat still to unlock, if any. */
export function nextFeat(s: Survivor = survivor): Feat | undefined {
  return FEATS.find((f) => f.level > s.level);
}
