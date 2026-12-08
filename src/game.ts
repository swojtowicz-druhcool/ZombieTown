import { armory, bounty, clearBonus, gearOf, gunStats, moduleDrops, saveArmory, type GunId, type GunStats } from './armory';
import { attackMul, bankXp, FEAT_VALUES, hasFeat, saveSurvivor, survivor } from './survivor';
import { defs, type BoonDef, type BoonEffect, type ZombieDef } from './defs';
import { catalog, charUrl, muzzleAt, loadImage, packUrl, pieceId, pieceUrl, useTileset } from './catalog';
import { gridToWorld, groundDist, HH, HW, screenDeltaToGrid, screenDist, TW } from './iso';
import { emptyIndex, fits, groundAt, inHazard, indexMap, inWater, objectId, type MapIndex } from './mapdata';
import { FlowField } from './pathfind';
import * as sfx from './sound';
import { offerSize, PERK, pv, rollBoons, rollOffer, trunkOffer, type Perk, type Ranks } from './perks';
import type { Camera, TownMap } from './types';
import { loadZoom, saveZoom } from './zoom';
import { settings } from './settings';

export interface Actor {
  gx: number;
  gy: number;
}

export interface Zombie extends Actor {
  kind: 'walker' | 'runner' | 'brute' | 'elite' | 'boss';
  hp: number;
  maxHp: number;
  speed: number;
  radius: number;
  hitR: number;
  /** Seconds until the zombie next checks for a straight line to its target, and the answer. */
  losT?: number;
  los?: boolean;
  color: string;
  skin: string;
  scale: number;
  phase: number;
  hit: number;
  /** Seconds of frost slow left, and how much it slows. */
  slow?: number;
  slowAmt?: number;
  /** Incendiary feat: seconds of burning left, and damage a second. */
  burn?: number;
  burnDps?: number;
  /** Buzzsaw hit cooldown. */
  sawCd?: number;
  /** The dash that last shoulder-charged this zombie. */
  dashHit?: number;
  executed?: boolean;
  /** Contact damage per second, before the time scale. */
  bite: number;
  /** The wave burst this zombie came from, if any. */
  wave?: number;
  /** Elite rush / boss summon timer, and seconds of rush left. */
  abilityCd?: number;
  rush?: number;
  /** Screen-space heading in radians (0 = east, clockwise), for directional sprites. */
  face?: number;
  /** Seconds left in the current melee swing; set while the zombie is biting. */
  swing?: number;
  /** Which of its look's attack animations the current swing plays. */
  attack?: number;
  /** The zombie pack look it is drawn with, like "ZombieMale3". */
  look?: string;
}

/** A sprite-drawn zombie playing its death animation where it fell. */
export interface Corpse extends Actor {
  face: number;
  t0: number;
  scale: number;
  look: string;
  /** Which of the look's death animations plays. */
  die: number;
}

/** Bodies stay where they fell; past this many the oldest are cleared to keep drawing cheap. */
export const MAX_CORPSES = 600;
/** The cap with the Bodies setting off. */
const FEW_CORPSES = 40;
/** One melee swing: an attack animation's 15 frames at 20 fps. */
export const ATTACK_S = 0.75;

export type StageType = 'assault' | 'horde' | 'elite' | 'boss' | 'onslaught';

type SpawnKind = 'walker' | 'runner' | 'brute';

export interface Stage {
  type: StageType;
  name: string;
  desc: string;
  /** Short tag on the HUD chip. */
  tag: string;
  /** Horde stages: zombies per ring burst. Elite stages: how many elites. */
  size: number;
  /** Multiplies the gap between steady spawns: above 1 is calmer, below 1 is busier. */
  pace: number;
  /** Steady-spawn shares that replace each kind's own (data/zombies.json); walkers take the rest. */
  mix?: Partial<Record<SpawnKind, number>>;
  /** Most zombies alive before the steady spawns pause. */
  cap?: number;
  /** Seconds between extra elites joining in, for the all-out stage. */
  eliteEvery?: number;
}

/** Seconds per stage. */
export const STAGE_LEN = 120;
/** Seconds between ring bursts in a horde stage. */
const BURST_EVERY = 20;
/** The trickle pauses while more than this many zombies are alive, unless the stage says otherwise. */
const TRICKLE_CAP = 60;
/** Every gem is worth this much more xp, so the player levels fast enough to keep up. */
const GEM_XP = 1.6;
/** Seconds a lightning bolt stays drawn. */
export const BOLT_LIFE = 0.22;
/** Seconds between boss summons. */
const SUMMON_EVERY = 5;
/**
 * How much tougher zombies are past the late start (the boss stage on), so the last stages stay
 * the hardest; 1 before it. Rates are in data/zombies.json.
 */
function lateScale(time: number, perSec: number): number {
  return 1 + Math.max(0, time - defs.zombies.scaling.lateStart) * perSec;
}

/** A 12-minute level: six 2-minute stages. */
export const STAGES: Stage[] = [
  { type: 'assault', tag: 'Assault', name: 'Initial assault', desc: 'They are waking up. Gear up while you can', size: 0, pace: 1.7, mix: { runner: 0.15, brute: 0 } },
  { type: 'horde', tag: 'Horde', name: 'The first horde', desc: 'A ring of the dead closes in', size: 16, pace: 1.8, mix: { runner: 0.3, brute: 0 } },
  { type: 'elite', tag: 'Elite', name: 'Something big', desc: 'An elite is hunting you', size: 1, pace: 1.1, mix: { runner: 0.3, brute: 0.08 } },
  { type: 'assault', tag: 'Assault', name: 'Second assault', desc: 'Runners and heavies push in', size: 0, pace: 0.95, mix: { runner: 0.38, brute: 0.24 } },
  { type: 'boss', tag: 'Boss', name: 'The Abomination', desc: 'Kill the boss', size: 1, pace: 1.4 },
  { type: 'onslaught', tag: 'All out', name: 'Final onslaught', desc: 'Everything they have. Hold out to the end', size: 0, pace: 0.8, mix: { runner: 0.34, brute: 0.24 }, cap: 85, eliteEvery: 35 },
];

/** Developer cheats, kept between visits. */
export interface DevOpts {
  god: boolean;
  xpMul: number;
  oneShot: boolean;
  stats: boolean;
}

const DEV_KEY = 'zombietown-dev';

function loadDev(): DevOpts {
  const base: DevOpts = { god: false, xpMul: 1, oneShot: false, stats: true };
  try {
    return { ...base, ...(JSON.parse(localStorage.getItem(DEV_KEY) ?? '{}') as Partial<DevOpts>) };
  } catch {
    return base;
  }
}

export function saveDev(dev: DevOpts): void {
  try {
    localStorage.setItem(DEV_KEY, JSON.stringify(dev));
  } catch {
    // Storage may be unavailable; the options still apply for this visit.
  }
}

/** Brutes, elites and bosses shrug off knockback. */
function heavy(z: Zombie): boolean {
  return z.kind === 'brute' || z.kind === 'elite' || z.kind === 'boss';
}

function knock(z: Zombie): number {
  if (z.kind === 'boss') return 0.1;
  if (z.kind === 'elite') return 0.3;
  return z.kind === 'brute' ? 0.5 : 1;
}

export interface Bullet extends Actor {
  vx: number;
  vy: number;
  life: number;
  /** Seconds since fired or last ricocheted; caps the tracer tail so it starts at the muzzle. */
  age: number;
  damage: number;
  kind: 'shot' | 'shard';
  crit: boolean;
  pierce: number;
  bounces: number;
  hits: Zombie[];
  /** Dev stats: what fired it, when not the gun. */
  src?: string;
  /** Height it flies at above its ground point, in world units; only drawing uses it. */
  lift: number;
}

export interface Gem extends Actor {
  value: number;
  gold?: boolean;
}

export interface Pickup extends Actor {
  heal: number;
  /** A relic from an elite: it unlocks a trunk perk. */
  relic?: boolean;
  /** The boss's trophy: picking it up offers three boss bonuses. */
  boon?: boolean;
  taken?: boolean;
}

export interface FxBurst {
  name: string;
  gx: number;
  gy: number;
  t0: number;
  life: number;
  angle?: number;
  /** Size of a strip effect, and how far above the ground it bursts, in world units. */
  scale?: number;
  lift?: number;
}

/** A lightning strike: from the sky onto the first point, then arcing through the rest. */
export interface Bolt {
  pts: Actor[];
  t0: number;
}

/** An expanding ground ring: explosions, frost pulses, second wind. */
export interface Ring extends Actor {
  t0: number;
  life: number;
  /** Final radius in screen pixels at zoom 1. */
  r: number;
  color: string;
}

export interface Turret extends Actor {
  life: number;
  cd: number;
  aim: number;
}

export const input = {
  keys: new Set<string>(),
  /** Set on a Shift press, so even a quick tap dashes. */
  dash: false,
  /** Touch thumbstick, -1..1 on each axis in screen space; its length sets the walking speed. */
  stick: { x: 0, y: 0 },
  x: 0,
  y: 0,
};

const U = TW / 128;
const BULLET_SPEED = 740 * U;
/** Auto-aim reach with no range perks or gun bonus. */
export const BASE_RANGE = 160 * U;
/** Share of kills that drop a medkit (one heart), before Lucky. */
const MEDKIT_CHANCE = 0.012;
/** Height of the barrel above the ground, in world units. Shots start under the measured muzzle and fly this high. */
const GUN_LIFT = 58;
/** Height bullets from a zombie (ricochets, shards) fly at: about its chest, per unit of scale. */
const CHEST_LIFT = 44;
/** Seconds with no target in range before the gun tops its clip up. */
const IDLE_RELOAD = 1;
/** Hearts a run starts with. */
const START_HEARTS = 3;
/** Seconds the player can't be hit again after taking a hit. */
const GRACE_S = 3;
export const BASE_SPEED = 220 * U;
/** Body sizes zombies path for: walkers and runners, and everything bigger. */
const NAV_RADII = [0.22, 0.34];
/**
 * Path search work per frame, in nav nodes, for each field. A search covers the whole map, so it
 * is spread over frames rather than done at once: one would stall a frame on a big map.
 */
const FLOW_BUDGET = 4000;
/** Seconds between a zombie's checks for a straight line to its target. */
const LOS_EVERY = 0.25;
/** The range ellipse fills this much of the view (its width, or twice its height). */
const RANGE_FIT = 0.95;
/** Speed share while wading, and for WET_LINGER seconds after climbing out. Zombies wade at this pace too. */
const WATER_SLOW = 0.5;
const WET_LINGER = 2;
/**
 * Most a shot strays from its target while the player stands in water, in radians either way.
 * Dry shots fly true. A walker at half the gun's range spans about ±0.11 rad, so at this
 * spread close shots still land and shots from mid range on hit about half as often.
 */
const WATER_AIM_ERROR = 0.2;

export class Game {
  map: TownMap;
  cam: Camera;
  editing = false;
  player: Actor = { gx: 8.5, gy: 8.5 };
  zombies: Zombie[] = [];
  bullets: Bullet[] = [];
  gems: Gem[] = [];
  pickups: Pickup[] = [];
  fx: FxBurst[] = [];
  corpses: Corpse[] = [];
  rings: Ring[] = [];
  turrets: Turret[] = [];
  decoy: (Actor & { life: number }) | null = null;
  index: MapIndex = emptyIndex();
  private flows: FlowField[] = [];
  time = 0;
  kills = 0;
  level = 1;
  xp = 0;
  xpNext = 5;
  /** Hearts left. */
  hp = START_HEARTS;
  maxHp = START_HEARTS;
  /** Seconds left of the grace period after a hit, when nothing can hurt the player. */
  graceT = 0;
  /** Regeneration and Phoenix: seconds toward the next heart. */
  regenT = 0;
  phoenixT = 0;
  /** Lifesteal: kills toward the next heart. */
  leechKills = 0;
  /** Seconds until some zombie nearby groans. */
  groanCd = 2;
  speed = BASE_SPEED;
  fireInterval = 0.45;
  fireCd = 0;
  bulletDamage = 1;
  shots = 1;
  range = BASE_RANGE;
  magnet = 130 * U;
  pickup = 34 * U;
  ranks: Ranks = {};
  /** The gun this run, and its stats with the armory's upgrades. */
  gun: GunId = armory.equipped;
  gs: GunStats = gunStats(armory.equipped, gearOf(armory, armory.equipped));
  /** Cash earned this run; it goes straight into the armory. */
  cashEarned = 0;
  /** Weapon modules picked up this run; they go straight into the armory. */
  modulesEarned = 0;
  /** Xp banked for the survivor this run (all xp gained goes there too). */
  private xpBanked = 0;
  /** Aegis feat: up and ready, or seconds until it is back. */
  aegisUp = false;
  aegisT = 0;
  private cashDirty = false;
  private cashSavedAt = 0;
  moving = false;
  /** Share of full speed the player is moving at: below 1 only when the touch stick is part-pushed. */
  throttle = 1;
  aim: number | null = null;
  /** Angle to the target in range, kept while reloading so the player still faces it. */
  lookAt: number | null = null;
  /** Rounds left in the clip. */
  ammo = 0;
  /** Seconds of reload left, and how long this reload takes in all. */
  reloadT = 0;
  reloadLen = 0;
  /** Seconds with nothing in range; a short lull tops the clip up. */
  idleT = 0;
  /** Screen angle the player's body faces: the aim while shooting, else the way they last moved. */
  face = Math.PI / 2;
  shake = 0;
  over = false;
  /** clock() when the player went down, for the death animation. */
  diedAt = 0;
  /** Frozen: nothing moves, spawns or animates until resumed. */
  paused = false;
  private pausedAt = 0;
  private pausedMs = 0;
  offer: Perk[] | null = null;
  offerId = 0;
  /** Boss bonuses on offer after the boss's trophy is picked up. */
  boonOffer: BoonDef[] | null = null;
  /** Boss bonuses taken this run. */
  boons: BoonDef[] = [];
  /** Lightning from boss bonuses, each with its own timer. */
  storms: { e: Extract<BoonEffect, { kind: 'lightning' }>; cd: number }[] = [];
  bolts: Bolt[] = [];
  /** Extra xp share and reload speed from boss bonuses. */
  xpBoost = 0;
  reloadBoost = 0;
  levelId = 'town';
  picking = false;
  preferredZoom = loadZoom();
  playerHurt = 0;
  spawnCd = 0.6;

  // Stages
  stage = 0;
  stageT = 0;
  stageKills = 0;
  burstCd = 0;
  waveId = 0;
  /** The last wave id before this stage began. */
  stageWave = 0;
  /** Bumped on each stage start so the UI can announce it. */
  stageSeq = 0;
  cleared = false;
  endless = false;
  /** Visible world size in screen pixels at zoom 1, set by the frame loop. */
  viewW = 800;
  viewH = 600;

  // Dev stats and cheats
  dev: DevOpts = loadDev();
  damageDealt = 0;
  /** Dev stats: damage by source, healing and hits taken, over the run and lately. */
  meter = new RunMeter();
  peakZombies = 0;
  xpGained = 0;

  // Perk timers and state
  sawAngle = 0;
  dashT = 0;
  dashCd = 0;
  dashId = 0;
  dashDir = { x: 1, y: 0 };
  lastDir = { x: 1, y: 0 };
  hitrunT = 0;
  medicT = 0;
  stormCd = 8;
  sentryCd = 3;
  novaCd = 12;
  windUsed = false;
  /** Phoenix: seconds until Second wind recharges. */
  windT = 0;
  /** Phantom: seconds the player can't be hurt after a dash. */
  phaseT = 0;
  /** Relics picked up and not yet spent: each grants a trunk perk once one is in reach. */
  relics = 0;
  /** What the open offer is: a level-up, or a relic's trunk perks. */
  offerKind: 'level' | 'relic' = 'level';
  /** Seconds the player stays slowed after leaving water. */
  wetT = 0;

  constructor(map: TownMap) {
    this.map = map;
    this.equip();
    this.startFeats();
    this.cam = { x: 0, y: 0, zoom: this.fitZoom };
    this.rebuild();
    this.placePlayer();
    const p = gridToWorld(this.player.gx, this.player.gy);
    this.cam.x = p.x;
    this.cam.y = p.y;
  }

  rank(id: string): number {
    return this.ranks[id] ?? 0;
  }

  rebuild(): void {
    this.index = indexMap(this.map);
    this.flows = NAV_RADII.map((r) => new FlowField(this.index, this.map.cols, this.map.rows, r));
    const at = this.decoy ?? this.player;
    for (const flow of this.flows) flow.update(at.gx, at.gy);
    this.nudge(this.player, 0.22);
    for (const z of this.zombies) this.nudge(z, z.radius);
  }

  /** After the map changes size: drop what fell off it and bring the player back on. */
  fitToMap(): void {
    const { cols, rows } = this.map;
    const on = (a: { gx: number; gy: number }) => a.gx >= 0 && a.gy >= 0 && a.gx < cols && a.gy < rows;
    this.zombies = this.zombies.filter(on);
    this.gems = this.gems.filter(on);
    this.pickups = this.pickups.filter(on);
    this.turrets = this.turrets.filter(on);
    this.bullets = this.bullets.filter(on);
    if (this.decoy && !on(this.decoy)) this.decoy = null;
    if (!on(this.player)) this.centrePlayer();
  }

  /** Put the player back at the start spot (the middle, or the nearest open place) and look there. */
  centrePlayer(): void {
    this.player.gx = this.map.cols / 2;
    this.player.gy = this.map.rows / 2;
    this.placePlayer();
    this.nudge(this.player, 0.22);
    this.wetT = 0;
    const p = gridToWorld(this.player.gx, this.player.gy);
    this.cam.x = p.x;
    this.cam.y = p.y;
  }

  private placePlayer(): void {
    const spots = [
      [this.map.cols / 2, this.map.rows / 2],
      [8.5, 8.5],
      [2.5, 2.5],
    ];
    for (const [gx, gy] of spots) {
      if (gx === undefined || gy === undefined) continue;
      if (fits(gx, gy, 0.22, this.index, this.map.cols, this.map.rows)) {
        this.player.gx = gx;
        this.player.gy = gy;
        return;
      }
    }
  }

  private nudge(ent: Actor, radius: number): void {
    if (fits(ent.gx, ent.gy, radius, this.index, this.map.cols, this.map.rows)) return;
    for (let rad = 0.4; rad < 10; rad += 0.4) {
      for (let a = 0; a < 10; a++) {
        const gx = ent.gx + Math.cos((a / 10) * Math.PI * 2) * rad;
        const gy = ent.gy + Math.sin((a / 10) * Math.PI * 2) * rad;
        if (fits(gx, gy, radius, this.index, this.map.cols, this.map.rows)) {
          ent.gx = gx;
          ent.gy = gy;
          return;
        }
      }
    }
  }


  private move(ent: Actor, dgx: number, dgy: number, radius: number): void {
    const solid = this.index;
    const { cols, rows } = this.map;
    if (fits(ent.gx + dgx, ent.gy + dgy, radius, solid, cols, rows)) {
      ent.gx += dgx;
      ent.gy += dgy;
      return;
    }
    if (fits(ent.gx + dgx, ent.gy, radius, solid, cols, rows)) ent.gx += dgx;
    if (fits(ent.gx, ent.gy + dgy, radius, solid, cols, rows)) ent.gy += dgy;
  }

  /** Push an actor along a screen-space direction by `px` screen pixels, respecting walls. */
  private shove(ent: Zombie, sx: number, sy: number, px: number): void {
    const len = Math.hypot(sx, sy) || 1;
    const d = screenDeltaToGrid((sx / len) * px, (sy / len) * px);
    this.move(ent, d.gx, d.gy, ent.radius);
  }

  /** Milliseconds that stop while paused; effects and animations are timed by this, not the wall clock. */
  clock(): number {
    return (this.paused ? this.pausedAt : performance.now()) - this.pausedMs;
  }

  /** Whether the run can be paused now: playing, with no menu up. */
  get canPause(): boolean {
    return !this.picking && !this.editing && !this.offer && !this.boonOffer && !this.over && !this.cleared;
  }

  setPaused(on: boolean): void {
    if (on === this.paused || (on && !this.canPause)) return;
    if (on) this.pausedAt = performance.now();
    else this.pausedMs += performance.now() - this.pausedAt;
    this.paused = on;
  }

  update(dt: number): void {
    if (this.paused) {
      if (this.canPause) return;
      this.setPaused(false);
    }
    this.shake = Math.max(0, this.shake - dt * 18);
    for (const z of this.zombies) z.hit = Math.max(0, z.hit - dt);
    this.playerHurt = Math.max(0, this.playerHurt - dt);
    const now = this.clock();
    this.fx = this.fx.filter((f) => now - f.t0 < f.life * 1000);
    const maxCorpses = settings.bodies ? MAX_CORPSES : FEW_CORPSES;
    if (this.corpses.length > maxCorpses) this.corpses.splice(0, this.corpses.length - maxCorpses);
    this.rings = this.rings.filter((r) => now - r.t0 < r.life * 1000);
    this.bolts = this.bolts.filter((b) => now - b.t0 < BOLT_LIFE * 1000);

    this.saveCash(this.over || this.cleared || this.picking);
    if (this.editing || this.offer || this.boonOffer || this.over || this.cleared || this.picking) {
      this.moving = false;
      this.aim = null;
      this.lookAt = null;
      input.dash = false;
      this.followCamera(dt, true);
      return;
    }

    this.time += dt;
    this.tickStage(dt);
    if (this.cleared) return;
    this.movePlayer(dt);
    this.followCamera(dt, false);
    this.updateZombies(dt);
    this.shoot(dt);
    this.face = this.lookAt ?? (this.moving ? Math.atan2(this.lastDir.y, this.lastDir.x) : this.face);
    this.tickPerks(dt);
    this.updateBullets(dt);
    this.updateDrops(dt);
    this.spawn(dt);
    this.hazards(dt);
    this.peakZombies = Math.max(this.peakZombies, this.zombies.length);
  }

  get stageInfo(): Stage {
    return STAGES[this.stage] ?? STAGES[STAGES.length - 1]!;
  }

  /** Living zombies from the current stage's wave bursts. */
  get waveLeft(): number {
    let n = 0;
    for (const z of this.zombies) if (z.wave !== undefined && z.wave > this.stageWave && z.hp > 0) n++;
    return n;
  }

  /** Living elites and bosses. */
  get bigOnes(): Zombie[] {
    return this.zombies.filter((z) => (z.kind === 'elite' || z.kind === 'boss') && z.hp > 0);
  }

  private tickStage(dt: number): void {
    if (this.time <= dt) this.enterStage(0);
    this.stageT += dt;
    if (this.stageT >= STAGE_LEN) {
      if (this.stage < STAGES.length - 1) {
        this.enterStage(this.stage + 1);
      } else if (!this.endless) {
        this.cleared = true;
        this.earn(clearBonus());
        this.earnModules(moduleDrops().clear);
        this.saveCash(true);
        this.time = Math.round(this.time);
        return;
      } else {
        this.stageT -= STAGE_LEN;
      }
    }
    const st = this.stageInfo;
    if (st.type === 'horde') {
      this.burstCd -= dt;
      if (this.burstCd <= 0) {
        this.burstCd = BURST_EVERY;
        this.ringBurst(st.size);
      }
    }
    if (st.eliteEvery) {
      // Endless keeps calling them in, a little more often as it goes.
      const every = this.endless ? Math.max(12, st.eliteEvery - (this.time - STAGES.length * STAGE_LEN) / 20) : st.eliteEvery;
      this.burstCd -= dt;
      if (this.burstCd <= 0) {
        this.burstCd = every;
        if (this.stageT > 5) this.spawnAt('elite', this.offscreenSpot(0.32));
      }
    }
  }

  private enterStage(i: number): void {
    this.stage = i;
    this.stageT = 0;
    this.stageKills = 0;
    this.stageSeq += 1;
    this.burstCd = 0;
    this.stageWave = this.waveId;
    const st = this.stageInfo;
    if (st.type === 'elite') for (let n = 0; n < st.size; n++) this.spawnAt('elite', this.offscreenSpot(0.32, n * Math.PI));
    if (st.type === 'boss') this.spawnAt('boss', this.offscreenSpot(0.45));
  }

  /** Skip to the next stage, moving the clock with it. */
  skipStage(): void {
    if (this.over || this.cleared) return;
    this.time += STAGE_LEN - this.stageT;
    this.stageT = STAGE_LEN;
    this.tickStage(0);
  }

  killAll(): void {
    for (const z of this.zombies) this.damage(z, z.hp + 1, 'cheat');
    this.zombies = this.zombies.filter((z) => z.hp > 0);
  }

  /** Dev: offer boss bonuses, as if the boss's trophy was picked up. */
  giveBoon(): void {
    if (this.over) return;
    this.openBoons();
  }

  /** Dev: hand the player a relic, as if an elite dropped it. */
  giveRelic(): void {
    if (this.over) return;
    this.relics += 1;
    this.openRelic();
  }

  /** Dev: one more rank of a perk, as if taken from an offer (past its cap if need be). */
  grantPerk(id: string): void {
    if (!PERK[id]) return;
    this.ranks[id] = this.rank(id) + 1;
    this.applyPerk(id);
  }

  levelUpNow(): void {
    if (this.offer || this.boonOffer || this.over) return;
    this.gainXp(this.xpNext - this.xp);
  }

  keepGoing(): void {
    this.cleared = false;
    this.endless = true;
    this.stageT = 0;
    this.stageSeq += 1;
  }

  /** Radius, in screen pixels at zoom 1, just past the corner of the view. */
  private get offscreenR(): number {
    return Math.hypot(this.viewW, this.viewH) / 2 / Math.max(0.05, this.cam.zoom) + 50 * U;
  }

  /** A spot off screen, on the map, that fits a zombie of this radius. */
  private offscreenSpot(radius: number, angle = Math.random() * Math.PI * 2): Actor | null {
    const R = this.offscreenR;
    for (let attempt = 0; attempt < 24; attempt++) {
      const a = angle + attempt * 0.9;
      const r = R * (1 + (attempt % 3) * 0.15);
      const spot = this.clampedSpot(a, r);
      if (screenDist(spot.gx, spot.gy, this.player.gx, this.player.gy) < R * 0.55) continue;
      if (fits(spot.gx, spot.gy, radius, this.index, this.map.cols, this.map.rows)) return spot;
    }
    return null;
  }

  /** A point at screen angle `a`, `r` screen pixels from the player, kept on the map. */
  private clampedSpot(a: number, r: number): Actor {
    const d = screenDeltaToGrid(Math.cos(a) * r, Math.sin(a) * r);
    return {
      gx: Math.min(this.map.cols - 0.45, Math.max(0.45, this.player.gx + d.gx)),
      gy: Math.min(this.map.rows - 0.45, Math.max(0.45, this.player.gy + d.gy)),
    };
  }

  /** Drop a ring of zombies around the player, just off screen. */
  private ringBurst(count: number): void {
    this.waveId += 1;
    const R = this.offscreenR;
    const room = Math.max(0, 220 - this.zombies.length);
    const n = Math.min(count, room);
    const offset = Math.random() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const kind = pickKind(this.time, this.stageInfo);
      const spec = zombieSpec(kind, this.time);
      const base = offset + (i / n) * Math.PI * 2;
      for (let attempt = 0; attempt < 8; attempt++) {
        const a = base + (attempt % 2 ? 1 : -1) * attempt * 0.05;
        const spot = this.clampedSpot(a, R * (1 + attempt * 0.04));
        if (!fits(spot.gx, spot.gy, spec.radius, this.index, this.map.cols, this.map.rows)) continue;
        this.zombies.push({ ...spec, ...spot, phase: Math.random() * 6, wave: this.waveId });
        break;
      }
    }
  }

  private spawnAt(kind: Zombie['kind'], spot: Actor | null): Zombie | null {
    if (!spot) return null;
    const z: Zombie = { ...zombieSpec(kind, this.time), gx: spot.gx, gy: spot.gy, phase: Math.random() * 6 };
    this.zombies.push(z);
    return z;
  }

  private followCamera(dt: number, loose: boolean): void {
    if (loose) return;
    const p = gridToWorld(this.player.gx, this.player.gy);
    const k = 1 - Math.pow(0.001, dt);
    this.cam.x += (p.x - this.cam.x) * k;
    this.cam.y += (p.y - this.cam.y) * k;
    this.cam.zoom += (this.fitZoom - this.cam.zoom) * k;
  }

  /** Zoom that just fits the attack range ellipse (range wide, range/2 tall) in the view, so it grows with the range. */
  get fitZoom(): number {
    const fit = Math.min(this.viewW / 2, this.viewH);
    // The gun's own reach doesn't move the camera; range perks do.
    return Math.max(0.05, (fit * RANGE_FIT) / (this.range / this.gs.range));
  }

  setZoom(value: number): void {
    this.preferredZoom = saveZoom(value);
    this.cam.zoom = this.preferredZoom;
  }

  get moveSpeed(): number {
    return this.speed * (1 + (this.hitrunT > 0 ? pv('hitrun', 'boost') : 0) + (this.medicT > 0 ? pv('medic', 'boost') : 0)) * this.waterSlow;
  }

  /** True while the player's feet are in water. */
  get wading(): boolean {
    return inWater(this.index, this.player.gx, this.player.gy);
  }

  /** Speed share from water: halved while wading and for a moment after. */
  get waterSlow(): number {
    return this.wetT > 0 ? WATER_SLOW : 1;
  }

  private movePlayer(dt: number): void {
    let sx = 0;
    let sy = 0;
    if (input.keys.has('KeyW') || input.keys.has('ArrowUp')) sy -= 1;
    if (input.keys.has('KeyS') || input.keys.has('ArrowDown')) sy += 1;
    if (input.keys.has('KeyA') || input.keys.has('ArrowLeft')) sx -= 1;
    if (input.keys.has('KeyD') || input.keys.has('ArrowRight')) sx += 1;
    let len = Math.hypot(sx, sy);
    // Share of full speed: keys always run flat out, the stick scales with how far it's pushed.
    let throttle = 1;
    if (!len && (input.stick.x || input.stick.y)) {
      sx = input.stick.x;
      sy = input.stick.y;
      len = Math.hypot(sx, sy);
      throttle = Math.min(1, len);
    }
    this.throttle = throttle;
    this.wetT = this.wading ? WET_LINGER : Math.max(0, this.wetT - dt);
    if (len) this.lastDir = { x: sx / len, y: sy / len };

    this.dashCd = Math.max(0, this.dashCd - dt);
    const wantDash = input.dash;
    input.dash = false;
    if (wantDash && this.canDash && this.dashCd <= 0 && this.dashT <= 0) {
      this.dashT = 0.16;
      this.dashCd = this.rank('phantom') ? pv('phantom', 'cd') : this.rank('dash') >= 2 ? pv('dash', 'cd2') : pv('dash', 'cd');
      if (this.rank('phantom')) this.phaseT = 0.16 + pv('phantom', 'time');
      this.dashId += 1;
      this.dashDir = { ...this.lastDir };
      if (this.rank('ghost')) this.decoy = { gx: this.player.gx, gy: this.player.gy, life: pv('ghost', 'time') };
    }

    if (this.dashT > 0) {
      this.dashT -= dt;
      this.moving = true;
      const v = BASE_SPEED * 4.5 * this.waterSlow * dt;
      const step = screenDeltaToGrid(this.dashDir.x * v, this.dashDir.y * v);
      this.move(this.player, step.gx, step.gy, 0.22);
      if (this.rank('charge')) {
        for (const z of this.zombies) {
          if (z.hp <= 0 || z.dashHit === this.dashId) continue;
          if (screenDist(z.gx, z.gy, this.player.gx, this.player.gy) > z.hitR + 18 * U) continue;
          z.dashHit = this.dashId;
          this.damage(z, pv('charge', 'damage'), 'charge');
          const dx = z.gx - this.player.gx;
          const dy = z.gy - this.player.gy;
          this.shove(z, (dx - dy) * HW, (dx + dy) * HH, pv('charge', 'push') * U * knock(z));
        }
      }
      return;
    }

    this.moving = len > 0;
    if (!len) return;
    const v = this.moveSpeed * throttle * dt;
    const step = screenDeltaToGrid((sx / len) * v, (sy / len) * v);
    this.move(this.player, step.gx, step.gy, 0.22);
  }

  /** The flow field sized for a zombie: walkers and runners share the small one. */
  private flowFor(z: Zombie): FlowField | undefined {
    return this.flows[z.radius <= NAV_RADII[0]! + 0.01 ? 0 : 1];
  }

  /** Grid-space point a zombie should walk toward: the target if it can see it, else the next step of its path. */
  private headFor(z: Zombie, target: Actor, dt: number): Actor {
    const flow = this.flowFor(z);
    if (!flow) return target;
    z.losT = (z.losT ?? Math.random() * LOS_EVERY) - dt;
    if (z.losT <= 0) {
      z.losT = LOS_EVERY;
      z.los = flow.clear(z.gx, z.gy, target.gx, target.gy);
    }
    if (z.los) return target;
    return flow.next(z.gx, z.gy) ?? target;
  }

  private updateZombies(dt: number): void {
    const scale = 1 + this.time / 80;
    const target = this.decoy ?? this.player;
    const summons: Zombie[] = [];
    for (const flow of this.flows) flow.track(target.gx, target.gy, FLOW_BUDGET);
    for (const z of this.zombies) {
      if (z.slow) {
        z.slow = Math.max(0, z.slow - dt);
        if (!z.slow) z.slowAmt = 0;
      }
      if (z.burn) {
        z.burn = Math.max(0, z.burn - dt);
        this.damage(z, (z.burnDps ?? 0) * dt, 'burn');
      }
      if (z.kind === 'elite' || z.kind === 'boss') this.ability(z, dt, summons);
      // Walk the path, at the strength the straight line had, so crowding pushes the same as before.
      const goal = this.headFor(z, target, dt);
      const reach = screenDist(z.gx, z.gy, target.gx, target.gy);
      const gdx = goal.gx - z.gx;
      const gdy = goal.gy - z.gy;
      const gl = Math.hypot((gdx - gdy) * HW, (gdx + gdy) * HH) || 1;
      let sx = (((gdx - gdy) * HW) / gl) * reach;
      let sy = (((gdx + gdy) * HH) / gl) * reach;
      if (sx || sy) z.face = Math.atan2(sy, sx);
      if (z.swing) z.swing = Math.max(0, z.swing - dt);
      for (const o of this.zombies) {
        if (o === z) continue;
        const dist = screenDist(z.gx, z.gy, o.gx, o.gy);
        if (dist > 0 && dist < 36 * U) {
          const odx = z.gx - o.gx;
          const ody = z.gy - o.gy;
          sx += ((odx - ody) * HW / dist) * 40 * U;
          sy += ((odx + ody) * HH / dist) * 40 * U;
        }
      }
      const len = Math.hypot(sx, sy) || 1;
      const wade = this.index.water.length && inWater(this.index, z.gx, z.gy) ? WATER_SLOW : 1;
      const speed = z.speed * (z.slow ? 1 - (z.slowAmt ?? 0) : 1) * ((z.rush ?? 0) > 0 ? 3 : 1) * wade;
      const step = screenDeltaToGrid((sx / len) * speed * dt, (sy / len) * speed * dt);
      this.move(z, step.gx, step.gy, z.radius);
      const touch = screenDist(z.gx, z.gy, this.player.gx, this.player.gy);
      if (touch < z.hitR + 14 * U) {
        // Each swing plays one attack animation through, picked at random.
        if (!z.swing) {
          z.swing = ATTACK_S;
          z.attack = Math.floor(Math.random() * Math.max(1, lookOf(z)?.attack.length ?? 1));
        }
        if (this.hurtPlayer(z.bite)) sfx.zombie('attack');
      }
    }
    this.zombies.push(...summons);
    this.checkDeath();
  }

  /** Elites rush the player now and then; the boss calls in walkers. */
  private ability(z: Zombie, dt: number, out: Zombie[]): void {
    z.rush = Math.max(0, (z.rush ?? 0) - dt);
    z.abilityCd = (z.abilityCd ?? 3) - dt;
    if (z.abilityCd > 0) return;
    if (z.kind === 'elite') {
      z.abilityCd = 4.5;
      z.rush = 0.7;
      this.ring(z, 50, '#c05cff', 0.35);
      return;
    }
    z.abilityCd = SUMMON_EVERY;
    this.ring(z, 140, '#ff5a3c', 0.5);
    this.shake = Math.max(this.shake, 5);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const d = screenDeltaToGrid(Math.cos(a) * 90 * U, Math.sin(a) * 90 * U);
      const spec = zombieSpec(i % 4 === 0 ? 'runner' : 'walker', this.time);
      const gx = z.gx + d.gx;
      const gy = z.gy + d.gy;
      if (!fits(gx, gy, spec.radius, this.index, this.map.cols, this.map.rows)) continue;
      out.push({ ...spec, gx, gy, phase: Math.random() * 6 });
    }
  }

  /** A hit: takes `hearts` hearts, then a grace period. Thick skin and Sidestep can turn it away. */
  /** True when the hit lands (a heart is lost). */
  private hurtPlayer(hearts: number): boolean {
    if (this.dashT > 0 || this.phaseT > 0 || this.graceT > 0 || this.dev.god) return false;
    this.graceT = GRACE_S;
    if (this.aegisUp) {
      this.aegisUp = false;
      this.aegisT = FEAT_VALUES.aegis.cd;
      this.ring(this.player, 60, '#c58cff', 0.4);
      return false;
    }
    const shrug = pv('skin', 'chance') * this.rank('skin') + (this.moving ? pv('dodge', 'chance') * this.rank('dodge') : 0);
    if (Math.random() < shrug) {
      this.ring(this.player, 50, '#4cc9ad', 0.3);
      return false;
    }
    this.hp -= Math.max(1, Math.round(hearts));
    this.meter.hurt(this.time, Math.max(1, Math.round(hearts)));
    this.playerHurt = 0.2;
    this.shake = Math.max(this.shake, 8);
    sfx.hurt();
    return true;
  }

  /** How loud something at `at` is: 1 at the player, 0 past the edge of the view. */
  private near(at: Actor): number {
    const hear = (Math.max(this.viewW, this.viewH) * 0.6) / Math.max(0.05, this.cam.zoom);
    return Math.max(0, 1 - screenDist(at.gx, at.gy, this.player.gx, this.player.gy) / hear);
  }

  /** The run's gun as a sound: shotguns fire pellets, slow heavy guns crack like a sniper. */
  get gunSound(): sfx.GunSound {
    if (this.gs.pellets > 1) return 'shotgun';
    return this.gs.interval >= 0.6 ? 'sniper' : 'rifle';
  }

  /** Now and then a zombie near the player groans; the more of them, the more often. */
  private groan(dt: number): void {
    if ((this.groanCd -= dt) > 0) return;
    const alive = this.zombies.filter((z) => z.hp > 0);
    this.groanCd = 0.8 + Math.random() * (alive.length > 10 ? 1.5 : 3.5);
    const z = alive[Math.floor(Math.random() * alive.length)];
    if (z) sfx.zombie('groan', this.near(z) * (z.kind === 'boss' || z.kind === 'elite' ? 1.4 : 1));
  }

  /** Restore hearts, up to the most the player can hold. */
  heal(hearts: number): void {
    const was = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + hearts);
    if (this.hp > was) this.meter.heal(this.time, this.hp - was);
  }

  private checkDeath(): void {
    if (this.dev.god) this.hp = Math.max(this.hp, 1);
    if (this.hp > 0) return;
    if (this.rank('wind') && !this.windUsed) {
      this.windUsed = true;
      if (this.rank('phoenix')) this.windT = pv('phoenix', 'cd');
      this.hp = Math.max(1, Math.min(this.maxHp, Math.round(pv('wind', 'hp'))));
      this.graceT = GRACE_S;
      this.shake = 10;
      const reach = pv('wind', 'radius');
      this.ring(this.player, reach, '#4cc9ad', 0.6);
      for (const z of this.zombies) {
        if (screenDist(z.gx, z.gy, this.player.gx, this.player.gy) > reach * U) continue;
        const dx = z.gx - this.player.gx;
        const dy = z.gy - this.player.gy;
        this.shove(z, (dx - dy) * HW, (dx + dy) * HH, 140 * U * knock(z));
      }
      return;
    }
    this.hp = 0;
    this.over = true;
    this.diedAt = this.clock();
  }

  private ring(at: Actor, r: number, color: string, life = 0.4): void {
    this.rings.push({ gx: at.gx, gy: at.gy, t0: this.clock(), life, r, color });
  }

  /** Nearest live zombie within maxD; `ground` measures across the iso ground, as the range ellipse does. */
  private nearest(from: Actor, maxD: number, skip?: Zombie[], ground = false): Zombie | null {
    let best: Zombie | null = null;
    let bestD = maxD;
    const dist = ground ? groundDist : screenDist;
    for (const z of this.zombies) {
      if (z.hp <= 0 || skip?.includes(z)) continue;
      const d = dist(z.gx, z.gy, from.gx, from.gy);
      if (d < bestD) {
        best = z;
        bestD = d;
      }
    }
    return best;
  }

  private angleTo(from: Actor, to: Actor): number {
    const dx = to.gx - from.gx;
    const dy = to.gy - from.gy;
    return Math.atan2((dx + dy) * HH, (dx - dy) * HW);
  }

  /** Bullets fly far enough to reach the auto-aim range. */
  get bulletLife(): number {
    return (this.range / (BULLET_SPEED * this.gs.speed)) * 1.27;
  }

  private makeBullet(from: Actor, ang: number, kind: Bullet['kind'] = 'shot', life = this.bulletLife, lift = GUN_LIFT, noseLen = 18 * U): Bullet {
    const crit = kind === 'shot' && Math.random() < pv('crit', 'chance') * this.rank('crit') + this.gs.crit;
    const speed = BULLET_SPEED * this.gs.speed;
    const vel = screenDeltaToGrid(Math.cos(ang) * speed, Math.sin(ang) * speed);
    const nose = screenDeltaToGrid(Math.cos(ang) * noseLen, Math.sin(ang) * noseLen);
    return {
      gx: from.gx + nose.gx,
      gy: from.gy + nose.gy,
      vx: vel.gx,
      vy: vel.gy,
      life,
      age: 0,
      damage: this.bulletDamage * this.gs.damage * (crit ? 2 : 1) * (this.rank('doom') ? pv('doom', 'mult') : 1) * (kind === 'shot' && this.hp === 1 && hasFeat('laststand') ? FEAT_VALUES.laststand.mult : 1),
      kind,
      crit,
      pierce: kind === 'shot' ? pv('pierce', 'per') * this.rank('pierce') + this.gs.pierce : 0,
      bounces: kind === 'shot' ? pv('rico', 'per') * this.rank('rico') : 0,
      hits: [],
      lift,
    };
  }

  /** Rounds a full clip holds; 0 when the gun never reloads. */
  get clipSize(): number {
    return Math.max(0, Math.round(this.gs.clip));
  }

  /** Seconds a reload takes, with Speed loader. */
  get reloadTime(): number {
    return (this.gs.reload * Math.max(0.2, 1 - pv('reload', 'faster') * this.rank('reload') - (hasFeat('hands') ? FEAT_VALUES.hands.faster : 0))) / (1 + this.reloadBoost);
  }

  private startReload(): void {
    if (this.reloadT > 0 || !this.clipSize) return;
    this.reloadLen = Math.max(0.05, this.reloadTime);
    this.reloadT = this.reloadLen;
    sfx.reload(false);
  }

  private shoot(dt: number): void {
    this.fireCd -= dt;
    if (this.reloadT > 0 && (this.reloadT -= dt) <= 0) {
      this.reloadT = 0;
      this.ammo = this.clipSize;
      sfx.reload(true);
    }
    const best = this.nearest(this.player, this.range, undefined, true);
    if (!best) {
      this.aim = null;
      this.lookAt = null;
      // A lull with nothing to shoot: top the clip up.
      if ((this.idleT += dt) >= IDLE_RELOAD && this.ammo < this.clipSize) this.startReload();
      return;
    }
    this.idleT = 0;
    const base = this.angleTo(this.player, best);
    this.lookAt = base;
    // Reloading: face the target, but no shooting pose.
    this.aim = this.reloadT > 0 ? null : base;
    if (this.fireCd > 0 || this.reloadT > 0) return;
    this.fireCd = this.fireInterval;
    if (this.clipSize) {
      this.ammo -= 1;
      if (this.ammo <= 0) this.startReload();
    }
    // Pellets fan evenly across the gun's spread; extra bullets from perks widen it a little.
    const fan = Math.max(this.gs.fan, 0.14 * (this.shots - 1));
    const step = this.shots > 1 ? fan / (this.shots - 1) : 0;
    const mid = (this.shots - 1) / 2;
    // Footing in water is poor: each bullet strays on its own.
    const stray = this.gs.jitter + (this.wading ? WATER_AIM_ERROR : 0);
    // Shots leave from the ground point under the barrel, as the shooting sprite holds it.
    const m = muzzleAt(base);
    const shift = m ? screenDeltaToGrid(m.x, m.y + GUN_LIFT) : screenDeltaToGrid(Math.cos(base) * 18 * U, Math.sin(base) * 18 * U);
    const muzzle = { gx: this.player.gx + shift.gx, gy: this.player.gy + shift.gy };
    for (let i = 0; i < this.shots; i++) {
      const off = stray ? (Math.random() * 2 - 1) * stray : 0;
      const b = this.makeBullet(muzzle, base + (i - mid) * step + off, 'shot', this.bulletLife, m ? GUN_LIFT : 18 * U, 0);
      this.meter.shot(b.crit);
      this.bullets.push(b);
      this.pointBlank(b);
    }
    sfx.gunshot(this.gunSound);
    this.shake = Math.max(this.shake, this.gs.kick);
    this.fx.push({
      name: 'muzzle_flash',
      gx: muzzle.gx,
      gy: muzzle.gy,
      lift: m ? GUN_LIFT : 18 * U,
      t0: this.clock(),
      life: 8 / 24,
      angle: base,
    });
  }

  /** A shot starts at the barrel, ahead of the body: hit whatever stands between the two. */
  private pointBlank(b: Bullet): void {
    const p = this.player;
    for (let s = 0; s < 1; s += 0.2) {
      const gx = p.gx + (b.gx - p.gx) * s;
      const gy = p.gy + (b.gy - p.gy) * s;
      const z = this.zombies.find((z) => z.hp > 0 && screenDist(gx, gy, z.gx, z.gy) < z.hitR);
      if (z) {
        b.gx = gx;
        b.gy = gy;
        this.bulletHit(b, z);
        return;
      }
    }
  }

  private tickPerks(dt: number): void {
    if (!this.aegisUp && hasFeat("aegis") && (this.aegisT -= dt) <= 0) {
      this.aegisUp = true;
      this.ring(this.player, 50, "#c58cff", 0.4);
    }
    this.graceT = Math.max(0, this.graceT - dt);
    this.groan(dt);
    if (this.rank('regen') && this.hp < this.maxHp && (this.regenT += dt * this.rank('regen')) >= pv('regen', 'every')) {
      this.regenT = 0;
      this.heal(1);
    }
    if (this.rank('phoenix')) {
      if (this.hp < this.maxHp && (this.phoenixT += dt) >= pv('phoenix', 'every')) {
        this.phoenixT = 0;
        this.heal(1);
      }
      if (this.windUsed && (this.windT -= dt) <= 0) {
        this.windUsed = false;
        this.ring(this.player, 120, '#4cc9ad', 0.5);
      }
    }
    this.phaseT = Math.max(0, this.phaseT - dt);
    this.hitrunT = Math.max(0, this.hitrunT - dt);
    this.medicT = Math.max(0, this.medicT - dt);
    if (this.decoy) {
      this.decoy.life -= dt;
      if (this.decoy.life <= 0) this.decoy = null;
    }

    if (this.rank('orbit')) {
      this.sawAngle += pv('orbit', 'spin') * dt;
      for (const z of this.zombies) z.sawCd = Math.max(0, (z.sawCd ?? 0) - dt);
      for (const blade of this.blades()) {
        for (const z of this.zombies) {
          if (z.hp <= 0 || (z.sawCd ?? 0) > 0) continue;
          if (screenDist(blade.gx, blade.gy, z.gx, z.gy) > z.hitR + 10 * U) continue;
          z.sawCd = 0.35;
          this.damage(z, pv('orbit', 'damage') * (1 + this.bulletDamage), 'blades');
        }
      }
    }

    if (this.rank('storm')) {
      this.stormCd -= dt;
      if (this.stormCd <= 0) {
        const tempest = this.rank('tempest') > 0;
        this.stormCd = tempest ? pv('tempest', 'every') : pv('storm', 'every');
        const n = Math.max(1, Math.round(tempest ? pv('tempest', 'bullets') : pv('storm', 'bullets')));
        for (let i = 0; i < n; i++) this.bullets.push({ ...this.makeBullet(this.player, (i / n) * Math.PI * 2), src: 'storm' });
        sfx.gunshot('shotgun', 0.8);
        this.ring(this.player, 90, '#ff9a3c', 0.3);
      }
    }

    for (const st of this.storms) {
      st.cd -= dt;
      if (st.cd <= 0) {
        st.cd = Math.max(0.05, st.e.every);
        this.strike(st.e);
      }
    }

    if (this.rank('sentry')) {
      this.sentryCd -= dt;
      if (this.sentryCd <= 0) {
        this.sentryCd = pv('sentry', 'every');
        this.turrets.push({ gx: this.player.gx, gy: this.player.gy, life: this.rank('sentry') >= 2 ? pv('sentry', 'life2') : pv('sentry', 'life'), cd: 0.3, aim: 0 });
      }
    }
    for (const t of this.turrets) {
      t.life -= dt;
      t.cd -= dt;
      const z = this.nearest(t, this.range, undefined, true);
      if (!z) continue;
      t.aim = this.angleTo(t, z);
      if (t.cd <= 0) {
        t.cd = pv('sentry', 'fire');
        this.bullets.push({ ...this.makeBullet(t, t.aim, 'shot', this.bulletLife, 14 * U), src: 'sentry' });
        sfx.gunshot('rifle', 0.35 * this.near(t));
      }
    }
    this.turrets = this.turrets.filter((t) => t.life > 0);

    if (this.rank('nova')) {
      this.novaCd -= dt;
      if (this.novaCd <= 0) {
        const zero = this.rank('zero') > 0;
        this.novaCd = zero ? pv('zero', 'every') : pv('nova', 'every');
        const reach = pv('nova', 'radius');
        this.ring(this.player, reach, zero ? '#e8f8ff' : '#9fd8ff', 0.7);
        const hit = zero ? pv('zero', 'damage') * this.bulletDamage * this.gs.damage : 0;
        for (const z of this.zombies) {
          if (z.hp <= 0 || screenDist(z.gx, z.gy, this.player.gx, this.player.gy) > reach * U) continue;
          z.slow = zero ? pv('zero', 'time') : pv('nova', 'time');
          z.slowAmt = Math.max(z.slowAmt ?? 0, zero ? pv('zero', 'slow') : pv('nova', 'slow'));
          if (hit) this.damage(z, hit, 'nova');
        }
      }
    }
  }

  /** One lightning strike: a random zombie in range, then arcs to the nearest ones beside it. */
  private strike(e: Extract<BoonEffect, { kind: 'lightning' }>): void {
    const R = this.range;
    const near = this.zombies.filter((z) => z.hp > 0 && groundDist(z.gx, z.gy, this.player.gx, this.player.gy) < R);
    if (!near.length) return;
    let z = near[Math.floor(Math.random() * near.length)]!;
    const base = this.bulletDamage * this.gs.damage;
    const hit: Zombie[] = [z];
    const pts: Actor[] = [{ gx: z.gx, gy: z.gy }];
    this.damage(z, base * e.damage, 'lightning');
    for (let i = 0; i < Math.round(e.arcs); i++) {
      const next = this.nearest(z, e.arcRange * U, hit);
      if (!next) break;
      hit.push(next);
      pts.push({ gx: next.gx, gy: next.gy });
      this.damage(next, base * e.arcDamage, 'lightning');
      z = next;
    }
    this.bolts.push({ pts, t0: this.clock() });
    this.ring(pts[0]!, 40, '#bfe6ff', 0.25);
    sfx.zap(this.near(pts[0]!));
  }

  /** Dash is on with the Dash perk, or with Phantom (its elite perk). */
  get canDash(): boolean {
    return this.rank('dash') > 0 || this.rank('phantom') > 0;
  }

  /** Buzzsaw blade positions around the player. */
  blades(): Actor[] {
    const n = this.rank('orbit');
    const out: Actor[] = [];
    for (let i = 0; i < n; i++) {
      const a = this.sawAngle + (i / n) * Math.PI * 2;
      const r = pv('orbit', 'radius') * U;
      const d = screenDeltaToGrid(Math.cos(a) * r, Math.sin(a) * r * 0.55);
      out.push({ gx: this.player.gx + d.gx, gy: this.player.gy + d.gy });
    }
    return out;
  }

  private updateBullets(dt: number): void {
    for (const b of this.bullets) {
      b.gx += b.vx * dt;
      b.gy += b.vy * dt;
      b.life -= dt;
      b.age += dt;
      for (const z of this.zombies) {
        if (z.hp <= 0 || b.hits.includes(z)) continue;
        if (screenDist(b.gx, b.gy, z.gx, z.gy) < z.hitR) {
          this.bulletHit(b, z);
          break;
        }
      }
    }
    this.bullets = this.bullets.filter((b) => b.life > 0);
    this.zombies = this.zombies.filter((z) => z.hp > 0);
  }

  private bulletHit(b: Bullet, z: Zombie): void {
    b.hits.push(z);
    const wasSlow = (z.slow ?? 0) > 0;
    this.damage(z, b.damage, b.src ?? 'gun');
    if (b.crit) this.fx.push({ name: 'hit_flash', gx: z.gx, gy: z.gy, t0: this.clock(), life: 8 / 20 });
    if (b.kind === 'shot') this.featHit(b, z);
    if (b.kind === 'shot') {
      const frost = this.rank('frost');
      if (frost) {
        z.slow = pv('frost', 'time');
        z.slowAmt = Math.max(z.slowAmt ?? 0, frost >= 2 ? pv('frost', 'slow2') : pv('frost', 'slow'));
      }
      const push = pv('stop', 'push') * this.rank('stop') + this.gs.push;
      if (push && z.hp > 0) {
        this.shove(z, (b.vx - b.vy) * HW, (b.vx + b.vy) * HH, push * U * knock(z));
      }
      const blast = this.rank('explode');
      if (blast) this.explode(z, b.damage * pv('explode', 'share'), blast >= 2 ? pv('explode', 'radius2') : pv('explode', 'radius'));
      if (b.crit && wasSlow && this.rank('shatter')) {
        const n = Math.max(1, Math.round(pv('shatter', 'shards')));
        for (let i = 0; i < n; i++) {
          const shard = this.makeBullet(z, (i / n) * Math.PI * 2 + Math.random() * 0.5, 'shard', 0.28, CHEST_LIFT * z.scale * U);
          shard.hits.push(z);
          shard.src = 'shards';
          this.bullets.push(shard);
        }
        this.ring(z, 50, '#9fd8ff', 0.3);
      }
    }
    const below = this.rank('doom') ? Math.max(pv('exec', 'below'), pv('doom', 'below')) : pv('exec', 'below');
    if (this.rank('exec') && z.kind !== 'boss' && z.hp > 0 && z.hp < z.maxHp * below) {
      z.executed = true;
      this.damage(z, z.hp + 1, 'execute');
    }

    if (b.pierce > 0) {
      b.pierce -= 1;
    } else if (b.bounces > 0) {
      b.bounces -= 1;
      const next = this.nearest(z, pv('rico', 'reach') * U, b.hits);
      if (!next) {
        b.life = 0;
        return;
      }
      const ang = this.angleTo(z, next);
      const vel = screenDeltaToGrid(Math.cos(ang) * BULLET_SPEED, Math.sin(ang) * BULLET_SPEED);
      b.gx = z.gx;
      b.gy = z.gy;
      b.lift = CHEST_LIFT * z.scale * U;
      b.vx = vel.gx;
      b.vy = vel.gy;
      b.life = Math.max(b.life, 0.4);
      b.age = 0;
    } else {
      b.life = 0;
    }
  }

  /** Survivor feats that act on a bullet hit: freeze, burn and arc. */
  private featHit(b: Bullet, z: Zombie): void {
    if (z.hp > 0 && hasFeat('frostbite') && Math.random() < FEAT_VALUES.frostbite.chance) {
      const f = FEAT_VALUES.frostbite;
      z.slow = Math.max(z.slow ?? 0, f.time);
      z.slowAmt = Math.max(z.slowAmt ?? 0, z.kind === 'boss' ? f.bossSlow : 1);
      this.ring(z, 26, '#9fd8ff', 0.25);
    }
    if (z.hp > 0 && hasFeat('ignite') && Math.random() < FEAT_VALUES.ignite.chance) {
      z.burn = FEAT_VALUES.ignite.time;
      z.burnDps = Math.max(z.burnDps && z.burn ? z.burnDps : 0, b.damage * FEAT_VALUES.ignite.share);
    }
    if (hasFeat('chain') && Math.random() < FEAT_VALUES.chain.chance) {
      const next = this.nearest(z, FEAT_VALUES.chain.reach * U, [z, ...b.hits]);
      if (next) {
        this.damage(next, b.damage * FEAT_VALUES.chain.share, 'chain');
        this.ring(next, 22, '#ffe066', 0.2);
      }
    }
  }

  private explode(center: Zombie, dmg: number, r: number): void {
    this.ring(center, r, '#f0563f', 0.3);
    for (const o of this.zombies) {
      if (o === center || o.hp <= 0) continue;
      if (screenDist(o.gx, o.gy, center.gx, center.gy) < r * U + o.hitR * 0.5) this.damage(o, dmg, 'explosion');
    }
  }

  private damage(z: Zombie, amount: number, src = 'gun'): void {
    if (z.hp <= 0) return;
    if (this.dev.oneShot) amount = Math.max(amount, z.hp);
    const dealt = Math.min(amount, z.hp);
    this.damageDealt += dealt;
    this.meter.damage(this.time, src, dealt);
    z.hp -= amount;
    z.hit = 0.08;
    if (z.hp <= 0) this.kill(z);
  }

  private kill(z: Zombie): void {
    if (z.hp < -50) return;
    z.hp = -999;
    this.kills += 1;
    this.stageKills += 1;
    const brute = heavy(z);
    sfx.zombie('death', this.near(z));
    this.earn(bounty(z.kind) * (this.rank('midas') ? pv('midas', 'cash') : 1) * (hasFeat('scavenger') ? FEAT_VALUES.scavenger.cash : 1));
    if (z.kind === 'boss') this.earnModules(moduleDrops().boss);
    else if (z.kind === 'elite' && Math.random() < moduleDrops().eliteChance) this.earnModules(1);
    if (hasFeat('corpse') && Math.random() < FEAT_VALUES.corpse.chance) {
      this.explode(z, this.bulletDamage * this.gs.damage * FEAT_VALUES.corpse.mult, FEAT_VALUES.corpse.radius);
    }
    const value = zdef(z.kind).xp;
    this.gems.push({ gx: z.gx, gy: z.gy, value: z.executed ? value * 2 : value, gold: value >= 15 });
    if (z.kind === 'elite' || z.kind === 'boss') {
      this.pickups.push({ gx: z.gx - 0.3, gy: z.gy + 0.2, heal: 1 });
      // Elites drop a relic for a trunk perk; the boss drops its trophy, for a boss bonus.
      if (z.kind === 'elite') this.pickups.push({ gx: z.gx + 0.3, gy: z.gy - 0.2, heal: 0, relic: true });
      else this.pickups.push({ gx: z.gx + 0.3, gy: z.gy - 0.2, heal: 0, boon: true });
      this.ring(z, z.kind === 'boss' ? 320 : 160, '#ffcc2e', 0.6);
      this.shake = z.kind === 'boss' ? 14 : 9;
    }
    if (this.rank('jackpot') && Math.random() < pv('jackpot', 'chance')) this.gems.push({ gx: z.gx - 0.2, gy: z.gy, value: pv('jackpot', 'value'), gold: true });
    if (Math.random() < MEDKIT_CHANCE + pv('lucky', 'more') * this.rank('lucky')) {
      this.pickups.push({ gx: z.gx + 0.2, gy: z.gy, heal: this.rank('medic') ? pv('medic', 'heal') : 1 });
    }
    if (this.rank('leech') && (this.leechKills += this.rank('leech')) >= pv('leech', 'kills')) {
      this.leechKills = 0;
      this.heal(1);
    }
    if (this.rank('hitrun')) this.hitrunT = this.rank('hitrun') >= 2 ? pv('hitrun', 'time2') : pv('hitrun', 'time');
    const look = lookOf(z);
    const splash = settings.gore ? splashFor(z) : undefined;
    if (splash) {
      this.fx.push({ name: splash, gx: z.gx, gy: z.gy, t0: this.clock(), life: 15 / 24, scale: Math.min(2, z.scale), lift: 36 * z.scale * U });
    }
    if (look && z.look) {
      const die = Math.floor(Math.random() * Math.max(1, look.die.length));
      this.corpses.push({ gx: z.gx, gy: z.gy, face: z.face ?? Math.PI / 2, t0: this.clock(), scale: z.scale, look: z.look, die });
    }
    if (z.kind === 'brute') this.shake = Math.max(this.shake, 6);
  }

  private updateDrops(dt: number): void {
    const xpMul = GEM_XP * (1 + pv('xp', 'more') * this.rank('xp') + pv('midas', 'more') * this.rank('midas') + this.xpBoost) * this.dev.xpMul * (hasFeat('veteran') ? FEAT_VALUES.veteran.xp : 1);
    this.gems = this.gems.filter((g) => {
      const d = screenDist(g.gx, g.gy, this.player.gx, this.player.gy);
      if (d < this.pickup) {
        this.gainXp(g.value * xpMul);
        return false;
      }
      if (d < this.magnet) {
        const dx = this.player.gx - g.gx;
        const dy = this.player.gy - g.gy;
        const sx = (dx - dy) * HW;
        const sy = (dx + dy) * HH;
        const len = Math.hypot(sx, sy) || 1;
        const pull = 280 * U;
        const delta = screenDeltaToGrid((sx / len) * pull * dt, (sy / len) * pull * dt);
        g.gx += delta.gx;
        g.gy += delta.gy;
      }
      return true;
    });
    for (const p of this.pickups) {
      if (screenDist(p.gx, p.gy, this.player.gx, this.player.gy) >= 30 * U) continue;
      p.taken = true;
      if (p.boon) {
        this.ring(p, 200, '#ff5a3c', 0.6);
        this.openBoons();
        continue;
      }
      if (p.relic) {
        this.relics += 1;
        this.ring(p, 140, '#ffcc2e', 0.5);
        this.openRelic();
        continue;
      }
      this.heal(p.heal);
      if (this.rank('medic')) this.medicT = pv('medic', 'time');
    }
    this.pickups = this.pickups.filter((p) => !p.taken);
  }

  /** Spend a held relic on a trunk perk, if one is in reach (its branch's capstone taken). */
  private openRelic(): void {
    if (this.offer || this.boonOffer || this.over || this.relics <= 0) return;
    const trunks = trunkOffer(this.ranks, this.level);
    if (!trunks.length) return;
    this.offer = trunks;
    this.offerKind = 'relic';
    this.offerId += 1;
  }

  /** Trunk perks a held relic is waiting on. */
  get relicWaiting(): boolean {
    return this.relics > 0 && !trunkOffer(this.ranks, this.level).length;
  }

  private gainXp(value: number): void {
    this.xp += value;
    this.xpGained += value;
    if (value > 0) {
      bankXp(survivor, value);
      this.xpBanked += value;
      this.cashDirty = true;
    }
    if (this.xp >= this.xpNext && !this.offer && !this.boonOffer) {
      this.xp -= this.xpNext;
      this.level += 1;
      this.xpNext = 4 + this.level * 3;
      this.offer = rollOffer(this.ranks, this.level, offerSize(this.ranks));
      this.offerKind = 'level';
      this.offerId += 1;
    }
  }

  private spawn(dt: number): void {
    this.spawnCd -= dt;
    const st = this.stageInfo;
    if (this.spawnCd > 0 || this.zombies.length > (st.cap ?? TRICKLE_CAP)) return;
    // Each stage sets its own pace; the trickle quickens over the 12 minutes either way.
    const interval = Math.max(0.3, 1.15 - this.time / 120) * st.pace;
    this.spawnCd = interval;
    const count = 1 + Math.floor(this.time / 80);
    for (let n = 0; n < count; n++) this.spawnOne();
  }

  private spawnOne(): void {
    const kind = pickKind(this.time, this.stageInfo);
    const spec = zombieSpec(kind, this.time);
    for (let attempt = 0; attempt < 16; attempt++) {
      const edge = Math.floor(Math.random() * 4);
      let gx = 0.5 + Math.random() * (this.map.cols - 1);
      let gy = 0.5 + Math.random() * (this.map.rows - 1);
      if (edge === 0) gx = 0.45;
      else if (edge === 1) gx = this.map.cols - 0.45;
      else if (edge === 2) gy = 0.45;
      else gy = this.map.rows - 0.45;
      if (screenDist(gx, gy, this.player.gx, this.player.gy) < 160 * U) continue;
      if (!fits(gx, gy, spec.radius, this.index, this.map.cols, this.map.rows)) continue;
      this.zombies.push({ ...spec, gx, gy, phase: Math.random() * 6 });
      return;
    }
  }

  private hazards(dt: number): void {
    if (!this.rank('hazmat') && !this.dev.god && inHazard(this.index, this.player.gx, this.player.gy)) {
      this.hurtPlayer(1);
      this.checkDeath();
    }
    for (const z of this.zombies) {
      if (inHazard(this.index, z.gx, z.gy)) this.damage(z, 10 * dt, 'hazard');
    }
    this.zombies = this.zombies.filter((z) => z.hp > 0);
  }

  adoptMap(map: TownMap): void {
    this.map = map;
    this.restart();
    const p = gridToWorld(this.player.gx, this.player.gy);
    this.cam.x = p.x;
    this.cam.y = p.y;
    this.cam.zoom = this.fitZoom;
  }

  restart(): void {
    this.setPaused(false);
    this.rebuild();
    this.zombies = [];
    this.bullets = [];
    this.gems = [];
    this.pickups = [];
    this.fx = [];
    this.corpses = [];
    this.rings = [];
    this.turrets = [];
    this.decoy = null;
    this.time = 0;
    this.kills = 0;
    this.level = 1;
    this.xp = 0;
    this.xpNext = 5;
    this.hp = START_HEARTS;
    this.maxHp = START_HEARTS;
    this.graceT = 0;
    this.regenT = 0;
    this.phoenixT = 0;
    this.leechKills = 0;
    this.speed = BASE_SPEED;
    this.fireCd = 0;
    this.equip();
    this.cashEarned = 0;
    this.modulesEarned = 0;
    this.xpBanked = 0;
    this.startFeats();
    this.magnet = 130 * U;
    this.pickup = 34 * U;
    this.ranks = {};
    this.sawAngle = 0;
    this.dashT = 0;
    this.dashCd = 0;
    this.wetT = 0;
    this.hitrunT = 0;
    this.medicT = 0;
    this.stormCd = pv('storm', 'every');
    this.sentryCd = 3;
    this.novaCd = pv('nova', 'every');
    this.windUsed = false;
    this.windT = 0;
    this.phaseT = 0;
    this.relics = 0;
    this.boonOffer = null;
    this.boons = [];
    this.storms = [];
    this.bolts = [];
    this.xpBoost = 0;
    this.reloadBoost = 0;
    this.offerKind = 'level';
    this.over = false;
    this.offer = null;
    this.stage = 0;
    this.stageT = 0;
    this.stageKills = 0;
    this.burstCd = 0;
    this.waveId = 0;
    this.stageWave = 0;
    this.cleared = false;
    this.endless = false;
    this.damageDealt = 0;
    this.meter = new RunMeter();
    this.peakZombies = 0;
    this.xpGained = 0;
    this.spawnCd = 0.6;
    this.placePlayer();
  }

  /** Survivor feats that set up a fresh run: the aegis, the extra heart. */
  private startFeats(): void {
    this.aegisUp = hasFeat('aegis');
    this.aegisT = 0;
    if (hasFeat('tough')) this.hp = this.maxHp = START_HEARTS + FEAT_VALUES.tough.hearts;
  }

  /** A gun's stats with the armory's upgrades and the survivor's attack, before perks. */
  private baseStats(id: GunId): GunStats {
    const s = gunStats(id, gearOf(armory, id));
    s.damage *= attackMul(survivor.level);
    return s;
  }

  /**
   * Dev: change guns mid-run. What perks and boss bonuses added on top of the old gun (fire
   * rate, range, extra pellets, crit, pierce) carries over to the new one. The armory's
   * equipped gun is left alone, so a restart goes back to it.
   */
  swapGun(id: GunId): void {
    if (id === this.gun) return;
    const old = this.baseStats(this.gun);
    const next = this.baseStats(id);
    const rate = this.fireInterval / old.interval;
    const reach = this.range / (BASE_RANGE * old.range);
    const extra = this.shots - old.pellets;
    next.crit += this.gs.crit - old.crit;
    next.pierce += this.gs.pierce - old.pierce;
    this.gun = id;
    this.gs = next;
    this.fireInterval = next.interval * rate;
    this.range = BASE_RANGE * next.range * reach;
    this.shots = Math.max(1, next.pellets + extra);
    this.ammo = this.clipSize;
    this.reloadT = 0;
    this.fireCd = 0;
  }

  /** Take the armory's equipped gun, with its upgrades, as the base for this run. */
  equip(): void {
    this.gun = armory.equipped;
    this.gs = this.baseStats(this.gun);
    this.fireInterval = this.gs.interval;
    this.bulletDamage = 1;
    this.shots = this.gs.pellets;
    this.range = BASE_RANGE * this.gs.range;
    this.ammo = this.clipSize;
    this.reloadT = 0;
  }

  /** Bank cash in the armory; saved now and then rather than on every kill. */
  private earn(cash: number): void {
    armory.cash += cash;
    this.cashEarned += cash;
    this.cashDirty = true;
  }

  private earnModules(n: number): void {
    if (n <= 0) return;
    armory.modules += n;
    this.modulesEarned += n;
    this.cashDirty = true;
  }

  /** Xp this run has banked for the survivor. */
  get xpBank(): number {
    return Math.round(this.xpBanked);
  }

  /** Save the armory's cash and modules and the survivor's xp; now and then, or now when forced. */
  saveCash(force = false): void {
    if (!this.cashDirty) return;
    const now = performance.now();
    if (!force && now - this.cashSavedAt < 3000) return;
    this.cashSavedAt = now;
    this.cashDirty = false;
    saveArmory(armory);
    saveSurvivor(survivor);
  }

  choose(perk: Perk): void {
    // A double tap can take the same offer twice before the screen closes.
    if (!this.offer?.includes(perk)) return;
    this.ranks[perk.id] = this.rank(perk.id) + 1;
    this.applyPerk(perk.id);
    if (this.offerKind === 'relic') this.relics -= 1;
    this.offer = null;
    this.offerKind = 'level';
    this.openRelic();
    if (!this.offer) this.gainXp(0);
  }

  private openBoons(): void {
    if (this.over) return;
    const list = rollBoons(3);
    if (!list.length) return;
    this.boonOffer = list;
    this.offerId += 1;
  }

  /** Take a boss bonus from the offer. */
  chooseBoon(boon: BoonDef): void {
    if (!this.boonOffer?.includes(boon)) return;
    this.boonOffer = null;
    this.boons.push(boon);
    for (const e of boon.effects) this.applyBoon(e);
    this.openRelic();
    if (!this.offer) this.gainXp(0);
  }

  private applyBoon(e: BoonEffect): void {
    if (e.kind === 'lightning') {
      this.storms.push({ e, cd: 0.3 });
      return;
    }
    if (e.kind === 'perk') {
      const perk = PERK[e.perk];
      if (!perk) return;
      for (let i = 0; i < Math.round(e.ranks) && this.rank(perk.id) < perk.max; i++) {
        this.ranks[perk.id] = this.rank(perk.id) + 1;
        this.applyPerk(perk.id);
      }
      return;
    }
    const k = 1 + e.add;
    const n = Math.round(e.add);
    switch (e.stat) {
      case 'damage': this.bulletDamage *= k; break;
      case 'rate': this.fireInterval /= Math.max(0.05, k); break;
      case 'speed': this.speed *= k; break;
      case 'range': this.range *= k; break;
      case 'reload': this.reloadBoost += e.add; break;
      case 'crit': this.gs.crit += e.add; break;
      case 'magnet': this.magnet *= k; this.pickup *= Math.sqrt(k); break;
      case 'xp': this.xpBoost += e.add; break;
      case 'hearts': this.maxHp += n; this.heal(n); break;
      case 'pierce': this.gs.pierce += n; break;
      case 'pellets': this.shots += n; break;
    }
  }

  /** Perks that change a stat directly; the rest are read from `ranks` where they act. */
  private applyPerk(id: string): void {
    switch (id) {
      case 'damage': this.bulletDamage += pv('damage', 'add'); break;
      case 'rate': this.fireInterval *= Math.max(0.05, 1 - pv('rate', 'faster')); break;
      case 'speed': this.speed *= 1 + pv('speed', 'more'); break;
      case 'hp': this.maxHp += Math.round(pv('hp', 'max')); this.heal(Math.round(pv('hp', 'heal'))); break;
      case 'spread': this.shots = Math.min(this.gs.pellets + 5, this.shots + Math.max(1, Math.round(pv('spread', 'add')))); break;
      case 'range': this.range *= 1 + pv('range', 'more'); break;
      case 'magnet': this.magnet += pv('magnet', 'reach'); this.pickup += pv('magnet', 'grab'); break;
      case 'tempest': this.shots += Math.max(1, Math.round(pv('tempest', 'extra'))); break;
      case 'vital': this.heal(Math.round(pv('vital', 'heal'))); break;
    }
  }
}

/** A zombie kind's definition, from data/zombies.json. */
function zdef(kind: Zombie['kind']): ZombieDef {
  return defs.zombies.kinds.find((k) => k.id === kind) ?? defs.zombies.kinds[0]!;
}

/**
 * A steady-spawn kind. The stage's mix sets each kind's share when it has one; otherwise each kind
 * past its start time (data/zombies.json) takes its own share. Walkers get the rest.
 */
function pickKind(time: number, stage?: Stage): Zombie['kind'] {
  const r = Math.random();
  let acc = 0;
  for (const k of defs.zombies.kinds) {
    if (!k.trickle) continue;
    const forced = stage?.mix?.[k.id as SpawnKind];
    const share = forced ?? (time > k.trickle.after ? k.trickle.share : 0);
    acc += share;
    if (r < acc) return k.id;
  }
  return 'walker';
}

function zombieSpec(kind: Zombie['kind'], time: number): Omit<Zombie, 'gx' | 'gy' | 'phase'> {
  return { ...baseSpec(kind, time), look: pickLook(kind) };
}

function baseSpec(kind: Zombie['kind'], time: number): Omit<Zombie, 'gx' | 'gy' | 'phase'> {
  const sc = defs.zombies.scaling;
  const d = zdef(kind);
  // Health grows with time; hpBase below 1 keeps the early game winnable.
  const hp = d.hp * sc.hpBase * (1 + time / sc.hpDoubleSecs) * lateScale(time, sc.lateHpPerSec) * (kind === 'boss' ? sc.bossHp : 1);
  const spec: Omit<Zombie, 'gx' | 'gy' | 'phase'> = {
    kind, hp, maxHp: hp, speed: d.speed * U, radius: d.radius, hitR: d.hitR * U, color: d.color, skin: d.skin, scale: d.scale, hit: 0, bite: d.bite,
  };
  if (d.abilityCd !== undefined) spec.abilityCd = d.abilityCd;
  return spec;
}

/** Zombie pack looks each kind is drawn from, by folder name; patterns are in data/zombies.json. */
function lookPool(kind: Zombie['kind']): RegExp {
  try {
    return new RegExp(zdef(kind).looks);
  } catch {
    return /^$/;
  }
}

/** How many walker looks one level uses, so a run only loads a handful of sheets. */
const WALKER_LOOKS = 8;
let walkerRoster: string[] = [];

function looksFor(kind: Zombie['kind']): string[] {
  const pool = lookPool(kind);
  const all = Object.keys(catalog.looks).filter((name) => pool.test(name));
  return all.length ? all : Object.keys(catalog.looks);
}

/** Pick a fresh set of walker looks for the next level. */
export function rollRoster(): void {
  walkerRoster = looksFor('walker')
    .map((name) => ({ name, k: Math.random() }))
    .sort((a, b) => a.k - b.k)
    .slice(0, WALKER_LOOKS)
    .map((r) => r.name);
}

function pickLook(kind: Zombie['kind']): string | undefined {
  const pool = kind === 'walker' && walkerRoster.length ? walkerRoster : looksFor(kind);
  return pool[Math.floor(Math.random() * pool.length)];
}

function lookOf(z: Zombie) {
  return z.look ? catalog.looks[z.look] : undefined;
}

/** A blood splash strip, or acid for the radioactive ones. */
function splashFor(z: Zombie): string | undefined {
  const group = z.look?.startsWith('ZombieRadioactive') ? 'Acid' : 'Blood';
  const names = Object.keys(catalog.fx).filter((name) => catalog.fx[name]?.group === group);
  return names[Math.floor(Math.random() * names.length)];
}

export async function preloadUsed(map: TownMap): Promise<void> {
  // The map's own tileset becomes the catalog's, before anything reads its pieces.
  await useTileset(map.tileset);
  rollRoster();
  const urls = new Set<string>();
  for (let y = 0; y < map.rows; y++) {
    for (let x = 0; x < map.cols; x++) urls.add(pieceUrl(groundAt(map, x, y)));
  }
  for (const d of map.decals) urls.add(pieceUrl(pieceId(d.name, d.dir)));
  for (const o of map.objects) urls.add(pieceUrl(objectId(o)));
  // Walk sheets up front; attack and death sheets load the first time they're needed.
  for (const name of walkerRoster) {
    const walk = catalog.looks[name]?.walk[0];
    if (walk) urls.add(packUrl(walk));
  }
  for (const def of Object.values(catalog.fx)) urls.add(packUrl(def.file));
  for (const file of Object.values(catalog.player?.sheets ?? {})) urls.add(charUrl(file));
  await Promise.all([...urls].map((u) => loadImage(u)));
}

/** Seconds the "lately" rates look back over. */
const METER_WINDOW = 5;

/**
 * Dev stats for a run: damage by source, hearts healed and lost, shots and crits, as run
 * totals and over the last few seconds (one-second buckets, keyed by run time).
 */
export class RunMeter {
  dmgBy: Record<string, number> = {};
  healed = 0;
  lost = 0;
  shots = 0;
  crits = 0;
  private recent: { sec: number; dmg: number; heal: number }[] = [];

  private bucket(t: number): { sec: number; dmg: number; heal: number } {
    const sec = Math.floor(t);
    let b = this.recent[this.recent.length - 1];
    if (!b || b.sec !== sec) {
      b = { sec, dmg: 0, heal: 0 };
      this.recent.push(b);
      while (this.recent.length && this.recent[0]!.sec <= sec - METER_WINDOW - 1) this.recent.shift();
    }
    return b;
  }

  damage(t: number, src: string, amount: number): void {
    this.dmgBy[src] = (this.dmgBy[src] ?? 0) + amount;
    if (src !== 'cheat') this.bucket(t).dmg += amount;
  }

  heal(t: number, hearts: number): void {
    this.healed += hearts;
    this.bucket(t).heal += hearts;
  }

  hurt(_t: number, hearts: number): void {
    this.lost += hearts;
  }

  shot(crit: boolean): void {
    this.shots += 1;
    if (crit) this.crits += 1;
  }

  /** Damage and healing per second over the last few seconds of run time `t`. */
  lately(t: number): { dps: number; hps: number } {
    const from = t - METER_WINDOW;
    let dmg = 0;
    let heal = 0;
    for (const b of this.recent) {
      if (b.sec + 1 <= from) continue;
      dmg += b.dmg;
      heal += b.heal;
    }
    const span = Math.max(1, Math.min(METER_WINDOW, t));
    return { dps: dmg / span, hps: heal / span };
  }
}
