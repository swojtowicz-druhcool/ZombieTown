// The perk tree. Each level-up offers perks the player can take now; taking
// ranks of a perk unlocks the ones that list it in `req`.

export type BranchId = 'fire' | 'gun' | 'surv' | 'move' | 'scav' | 'tech';

export interface Branch {
  id: BranchId;
  name: string;
  color: string;
}

export interface Perk {
  id: string;
  branch: BranchId;
  tier: number;
  name: string;
  desc: string;
  icon: string;
  /** Ranks the perk can be taken; Infinity for no cap. */
  max: number;
  /** [perk id, ranks needed] */
  req?: [string, number][];
  /** Player level needed. */
  level?: number;
  capstone?: boolean;
}

export const BRANCHES: Record<BranchId, Branch> = {
  fire: { id: 'fire', name: 'Firepower', color: '#f0563f' },
  gun: { id: 'gun', name: 'Gunsmith', color: '#ff9a3c' },
  surv: { id: 'surv', name: 'Survival', color: '#4cc9ad' },
  move: { id: 'move', name: 'Mobility', color: '#62b4f2' },
  scav: { id: 'scav', name: 'Scavenging', color: '#ecd34f' },
  tech: { id: 'tech', name: 'Gadgets', color: '#b394ff' },
};

export const PERKS: Perk[] = [
  { id: 'damage', branch: 'fire', tier: 1, icon: 'bullet', name: 'Hollow points', max: 5, desc: 'Bullets hit harder: +100% of the gun\'s base damage' },
  { id: 'crit', branch: 'fire', tier: 2, icon: 'crit', name: 'Crit rounds', max: 3, req: [['damage', 1]], desc: '+10% chance for double damage' },
  { id: 'pierce', branch: 'fire', tier: 2, icon: 'pierce', name: 'Piercing', max: 2, req: [['damage', 2]], desc: 'Bullets pass through 1 more zombie' },
  { id: 'explode', branch: 'fire', tier: 3, icon: 'burst', name: 'Explosive rounds', max: 2, req: [['crit', 1], ['pierce', 1]], desc: 'Hits burst for a third of their damage nearby; rank 2 is wider' },
  { id: 'exec', branch: 'fire', tier: 4, icon: 'skull', name: 'Executioner', max: 1, capstone: true, req: [['explode', 2]], desc: 'Hits kill zombies under 15% health; executed brutes drop double xp' },

  { id: 'rate', branch: 'gun', tier: 1, icon: 'trigger', name: 'Trigger job', max: 5, desc: 'Shoot 16% more often' },
  { id: 'range', branch: 'gun', tier: 1, icon: 'scope', name: 'Long barrel', max: 3, desc: '+25% range, and bullets fly that far' },
  { id: 'spread', branch: 'gun', tier: 2, icon: 'fan', name: 'Fan fire', max: 5, req: [['rate', 1]], desc: '+1 bullet per shot' },
  { id: 'stop', branch: 'gun', tier: 2, icon: 'push', name: 'Stopping power', max: 2, req: [['range', 1]], desc: 'Hits knock zombies back' },
  { id: 'rico', branch: 'gun', tier: 3, icon: 'bounce', name: 'Ricochet', max: 2, req: [['spread', 2], ['stop', 1]], desc: 'Bullets bounce to 1 more zombie' },
  { id: 'storm', branch: 'gun', tier: 4, icon: 'ring', name: 'Bullet storm', max: 1, capstone: true, req: [['rico', 1], ['rate', 3]], desc: 'Every 8s, fire a ring of 16 bullets' },

  { id: 'hp', branch: 'surv', tier: 1, icon: 'medkit', name: 'Field dressing', max: 5, desc: '+30 max health and heal 30' },
  { id: 'vital', branch: 'surv', tier: 1, icon: 'syringe', name: 'Adrenaline', max: Infinity, desc: 'Heal 35 health' },
  { id: 'regen', branch: 'surv', tier: 2, icon: 'regen', name: 'Regeneration', max: 3, req: [['hp', 1]], desc: 'Heal 2 health per second' },
  { id: 'skin', branch: 'surv', tier: 2, icon: 'shield', name: 'Thick skin', max: 3, req: [['hp', 2]], desc: 'Take 15% less damage from zombies' },
  { id: 'leech', branch: 'surv', tier: 3, icon: 'drop', name: 'Lifesteal', max: 2, req: [['regen', 2]], desc: 'Heal 2 health per kill' },
  { id: 'hazmat', branch: 'surv', tier: 3, icon: 'hazard', name: 'Hazmat', max: 1, req: [['skin', 1]], desc: 'Hazards no longer hurt you' },
  { id: 'wind', branch: 'surv', tier: 4, icon: 'wind', name: 'Second wind', max: 1, capstone: true, req: [['leech', 1], ['hazmat', 1]], desc: 'Once per run, a killing blow leaves you at half health and throws zombies back' },

  { id: 'speed', branch: 'move', tier: 1, icon: 'boot', name: 'Boots', max: 4, desc: 'Move 12% faster' },
  { id: 'dodge', branch: 'move', tier: 2, icon: 'dodge', name: 'Sidestep', max: 3, req: [['speed', 1]], desc: 'Take 10% less damage while moving' },
  { id: 'dash', branch: 'move', tier: 2, icon: 'dash', name: 'Dash', max: 2, req: [['speed', 2]], desc: 'Shift to dash through danger; 4s cooldown, 3s at rank 2' },
  { id: 'hitrun', branch: 'move', tier: 3, icon: 'bolt', name: 'Hit and run', max: 2, req: [['dodge', 1]], desc: 'Each kill gives +20% speed for a moment' },
  { id: 'charge', branch: 'move', tier: 3, icon: 'charge', name: 'Shoulder charge', max: 1, req: [['dash', 1], ['skin', 1]], desc: 'Dashing through zombies hurts and knocks them back' },
  { id: 'ghost', branch: 'move', tier: 4, icon: 'ghost', name: 'Decoy', max: 1, capstone: true, req: [['hitrun', 1], ['charge', 1]], desc: 'Each dash leaves a decoy zombies chase for 2s' },

  { id: 'magnet', branch: 'scav', tier: 1, icon: 'magnet', name: 'Greedy', max: 3, desc: 'Pull xp from farther away' },
  { id: 'xp', branch: 'scav', tier: 2, icon: 'gem', name: 'Scholar', max: 3, req: [['magnet', 1]], desc: '+15% xp from gems' },
  { id: 'lucky', branch: 'scav', tier: 2, icon: 'clover', name: 'Lucky', max: 2, req: [['magnet', 1]], desc: 'Medkits drop more often' },
  { id: 'options', branch: 'scav', tier: 3, icon: 'cards', name: 'Wide options', max: 1, req: [['xp', 2]], desc: 'Level-ups offer 4 perks instead of 3' },
  { id: 'medic', branch: 'scav', tier: 3, icon: 'cross', name: 'Field medic', max: 1, req: [['lucky', 1]], desc: 'Medkits heal 40 and give a burst of speed' },
  { id: 'jackpot', branch: 'scav', tier: 4, icon: 'coin', name: 'Jackpot', max: 1, capstone: true, req: [['options', 1], ['medic', 1]], desc: '5% of kills drop a gold gem worth 10 xp' },

  { id: 'orbit', branch: 'tech', tier: 1, icon: 'saw', name: 'Buzzsaw', max: 3, level: 5, desc: 'A blade circles you; +1 blade per rank' },
  { id: 'frost', branch: 'tech', tier: 1, icon: 'snow', name: 'Frost rounds', max: 2, level: 5, req: [['damage', 1]], desc: 'Hits slow zombies; rank 2 slows more' },
  { id: 'sentry', branch: 'tech', tier: 2, icon: 'turret', name: 'Sentry', max: 2, level: 8, req: [['orbit', 1]], desc: 'Every 20s, drop a turret that shoots for a while' },
  { id: 'shatter', branch: 'tech', tier: 2, icon: 'shard', name: 'Shatter', max: 1, req: [['frost', 2], ['crit', 1]], desc: 'Crits on slowed zombies burst into ice shards' },
  { id: 'nova', branch: 'tech', tier: 3, icon: 'nova', name: 'Cryo nova', max: 1, capstone: true, req: [['sentry', 1], ['shatter', 1]], desc: 'Every 12s, a frost pulse slows every zombie near you' },
];

export const PERK: Record<string, Perk> = Object.fromEntries(PERKS.map((p) => [p.id, p]));

export type Ranks = Record<string, number>;

const rankOf = (ranks: Ranks, id: string): number => ranks[id] ?? 0;

/** Requirements still missing, as short labels such as "Piercing 2" or "level 5". */
export function missing(perk: Perk, ranks: Ranks, level: number): string[] {
  const out: string[] = [];
  for (const [id, need] of perk.req ?? []) {
    if (rankOf(ranks, id) < need) out.push(`${PERK[id]?.name ?? id}${need > 1 ? ` ${need}` : ''}`);
  }
  if (perk.level && level < perk.level) out.push(`level ${perk.level}`);
  return out;
}

export function canTake(perk: Perk, ranks: Ranks, level: number): boolean {
  return rankOf(ranks, perk.id) < perk.max && missing(perk, ranks, level).length === 0;
}

export interface Lead {
  perk: Perk;
  /** What would still be missing after taking one more rank of the offered perk. */
  missing: string[];
  /** Already takeable before this pick. */
  already: boolean;
}

/** Perks that list `perk` as a requirement, and what each would still need once it is taken. */
export function leadsTo(perk: Perk, ranks: Ranks, level: number): Lead[] {
  const after = { ...ranks, [perk.id]: rankOf(ranks, perk.id) + 1 };
  return PERKS.filter((p) => p.req?.some(([id]) => id === perk.id) && rankOf(ranks, p.id) < p.max).map((p) => ({
    perk: p,
    missing: missing(p, after, level),
    already: missing(p, ranks, level).length === 0,
  }));
}

export function rollOffer(ranks: Ranks, level: number, count: number): Perk[] {
  const bag = PERKS.filter((p) => p.id !== 'vital' && canTake(p, ranks, level));
  const out: Perk[] = [];
  while (out.length < count && bag.length) {
    const [p] = bag.splice(Math.floor(Math.random() * bag.length), 1);
    if (p) out.push(p);
  }
  const vital = PERK.vital;
  if (out.length < count && vital) out.push(vital);
  return out;
}
