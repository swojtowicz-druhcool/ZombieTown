// The perk tree. Each level-up offers perks the player can take now; taking
// ranks of a perk unlocks the ones that list it in `req`.

import { defs, onDefs, type BoonDef, type PerkDef } from './defs';

export type BranchId = string;

export interface Branch {
  id: BranchId;
  name: string;
  color: string;
  hidden?: boolean;
}

/** A perk as the game uses it: the definition, with no cap as Infinity. */
export interface Perk extends PerkDef {
  /** Ranks the perk can be taken; Infinity for no cap. */
  max: number;
}

// Filled from data/perks.json (edited in the game editor) and refilled when it changes.
export const BRANCHES: Record<BranchId, Branch> = {};
export const PERKS: Perk[] = [];
export const PERK: Record<string, Perk> = {};
/** Boss bonuses. */
export const BOONS: BoonDef[] = [];

function syncPerks(): void {
  for (const key of Object.keys(BRANCHES)) delete BRANCHES[key];
  for (const b of defs.perks.branches) BRANCHES[b.id] = { ...b };
  PERKS.splice(0, PERKS.length, ...defs.perks.perks.map((p) => ({ ...p, values: { ...p.values }, max: p.max > 0 ? p.max : Infinity })));
  for (const key of Object.keys(PERK)) delete PERK[key];
  for (const p of PERKS) PERK[p.id] = p;
  BOONS.splice(0, BOONS.length, ...(defs.perks.boons ?? []));
}
syncPerks();
onDefs((name) => {
  if (name === 'perks') syncPerks();
});

/** A number a perk's effect reads, from its values. */
export function pv(id: string, key: string): number {
  return PERK[id]?.values[key] ?? 0;
}

/** Trunk perks a relic can grant now: those whose requirements (the branch capstone) are met. */
export function trunkOffer(ranks: Ranks, level: number): Perk[] {
  return PERKS.filter((p) => p.trunk && !BRANCHES[p.branch]?.hidden && canTake(p, ranks, level));
}

/** Three boss bonuses at random. */
export function rollBoons(count = 3): BoonDef[] {
  const bag = [...BOONS];
  const out: BoonDef[] = [];
  while (out.length < count && bag.length) out.push(bag.splice(Math.floor(Math.random() * bag.length), 1)[0]!);
  return out;
}

/** Choices a level-up offers. */
export function offerSize(ranks: Ranks): number {
  return (ranks.options ?? 0) > 0 ? pv('options', 'choices') || defs.perks.offer.choices : defs.perks.offer.choices;
}

export type Ranks = Record<string, number>;

const rankOf = (ranks: Ranks, id: string): number => ranks[id] ?? 0;

/** Requirements still missing, as short labels such as "Piercing 2", "A or B" or "level 5". */
export function missing(perk: Perk, ranks: Ranks, level: number): string[] {
  const out: string[] = [];
  const label = ([id, need]: [string, number]) => `${PERK[id]?.name ?? id}${need > 1 ? ` ${need}` : ''}`;
  const req = perk.req ?? [];
  if (perk.any && req.length) {
    if (!req.some(([id, need]) => rankOf(ranks, id) >= need)) out.push(req.map(label).join(' or '));
  } else {
    for (const r of req) if (rankOf(ranks, r[0]) < r[1]) out.push(label(r));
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
  const bag = PERKS.filter((p) => p.id !== 'vital' && !p.trunk && !BRANCHES[p.branch]?.hidden && canTake(p, ranks, level));
  const out: Perk[] = [];
  while (out.length < count && bag.length) {
    const [p] = bag.splice(Math.floor(Math.random() * bag.length), 1);
    if (p) out.push(p);
  }
  const vital = PERK.vital;
  if (out.length < count && vital) out.push(vital);
  return out;
}
