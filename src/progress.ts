// Level progress: the longest each level has been survived, and the milestone rewards the player
// has claimed. Rewards unlock as a run passes their time and wait on the menu until claimed.
import { armory, saveArmory } from './armory';
import { saveSurvivor, survivor } from './survivor';

const KEY = 'zombietown-progress';

/** One level's record. */
export interface LevelProgress {
  /** Longest survived, in seconds. */
  best: number;
  /** Milestone indexes already claimed. */
  claimed: number[];
}

export interface Reward {
  cash?: number;
  xp?: number;
  modules?: number;
}

export interface Milestone {
  /** Seconds survived to unlock it. */
  at: number;
  label: string;
}

/** Four milestones a level; the last is clearing it. Times in seconds. */
export const MILESTONES: Milestone[] = [
  { at: 4 * 60, label: 'Survive 4:00' },
  { at: 6 * 60, label: 'Survive 6:00' },
  { at: 8 * 60, label: 'Survive 8:00' },
  { at: 12 * 60, label: 'Clear the level' },
];

/** What a milestone pays on the `levelIndex`-th level (0-based); later levels pay more. */
export function rewardFor(levelIndex: number, milestone: number): Reward {
  const m = 1 + 0.5 * levelIndex;
  switch (milestone) {
    case 0: return { cash: Math.round(150 * m) };
    case 1: return { xp: Math.round(150 * m) };
    case 2: return { modules: 1 + Math.floor(levelIndex / 2) };
    default: return { cash: Math.round(400 * m), modules: 2 + Math.floor(levelIndex / 2) };
  }
}

type Store = Record<string, LevelProgress>;

function load(): Store {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Partial<LevelProgress>>;
    const out: Store = {};
    for (const [id, p] of Object.entries(raw ?? {})) {
      out[id] = {
        best: Math.max(0, Number(p?.best) || 0),
        claimed: Array.isArray(p?.claimed) ? p.claimed.filter((n): n is number => Number.isInteger(n)) : [],
      };
    }
    return out;
  } catch {
    return {};
  }
}

const store: Store = load();

function save(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* progress still holds for this visit */
  }
}

export function progressOf(id: string): LevelProgress {
  return store[id] ?? { best: 0, claimed: [] };
}

/** A milestone's state on a level: still locked, ready to claim, or claimed. */
export function milestoneState(id: string, i: number): 'locked' | 'ready' | 'claimed' {
  const p = progressOf(id);
  if (p.claimed.includes(i)) return 'claimed';
  return p.best >= MILESTONES[i]!.at ? 'ready' : 'locked';
}

/** Rewards waiting to be claimed on a level. */
export function unclaimed(id: string): number {
  return MILESTONES.filter((_, i) => milestoneState(id, i) === 'ready').length;
}

/**
 * Note how long the current run has lasted. Saves only when the record passes a milestone, or
 * when `force` (the run ended); returns the milestone just reached, if any.
 */
export function noteSurvived(id: string, secs: number, force = false): number {
  const p = (store[id] ??= { best: 0, claimed: [] });
  if (secs <= p.best) {
    if (force) save();
    return -1;
  }
  const passed = MILESTONES.findIndex((m) => p.best < m.at && secs >= m.at);
  p.best = secs;
  if (passed >= 0 || force) save();
  return passed;
}

/** Claim a ready milestone: pay its reward into the armory and survivor. */
export function claim(id: string, levelIndex: number, i: number): Reward | null {
  if (milestoneState(id, i) !== 'ready') return null;
  const r = rewardFor(levelIndex, i);
  if (r.cash) armory.cash += r.cash;
  if (r.modules) armory.modules += r.modules;
  if (r.xp) {
    survivor.xp += r.xp;
    survivor.lifetime += r.xp;
  }
  (store[id] ??= { best: 0, claimed: [] }).claimed.push(i);
  save();
  saveArmory(armory);
  saveSurvivor(survivor);
  return r;
}

/** A level is open once the one before it has been cleared. */
export function unlocked(ids: string[], index: number): boolean {
  if (index <= 0) return true;
  const prev = ids[index - 1];
  return !!prev && progressOf(prev).best >= MILESTONES[MILESTONES.length - 1]!.at;
}
