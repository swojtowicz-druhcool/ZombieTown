import { assetUrl, catalog, decalUrl, fxUrl, groundUrl, loadImage } from './catalog';
import { gridToWorld, HH, HW, screenDeltaToGrid, screenDist, TW } from './iso';
import { groundTile } from './mapdata';
import { emptyIndex, fits, inHazard, indexMap, type MapIndex } from './mapdata';
import { rollOffer, type Perk, type Ranks } from './perks';
import type { Camera, TownMap } from './types';
import { loadZoom, saveZoom } from './zoom';

export interface Actor {
  gx: number;
  gy: number;
}

export interface Zombie extends Actor {
  kind: 'walker' | 'runner' | 'brute';
  hp: number;
  maxHp: number;
  speed: number;
  radius: number;
  hitR: number;
  color: string;
  skin: string;
  scale: number;
  phase: number;
  hit: number;
  /** Seconds of frost slow left, and how much it slows. */
  slow?: number;
  slowAmt?: number;
  /** Buzzsaw hit cooldown. */
  sawCd?: number;
  /** The dash that last shoulder-charged this zombie. */
  dashHit?: number;
  executed?: boolean;
}

export interface Bullet extends Actor {
  vx: number;
  vy: number;
  life: number;
  damage: number;
  kind: 'shot' | 'shard';
  crit: boolean;
  pierce: number;
  bounces: number;
  hits: Zombie[];
}

export interface Gem extends Actor {
  value: number;
  gold?: boolean;
}

export interface Pickup extends Actor {
  heal: number;
}

export interface FxBurst {
  name: string;
  gx: number;
  gy: number;
  t0: number;
  life: number;
  angle?: number;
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
  x: 0,
  y: 0,
};

const U = TW / 128;
const BULLET_SPEED = 740 * U;
const BASE_RANGE = 320 * U;
const BASE_SPEED = 220 * U;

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
  rings: Ring[] = [];
  turrets: Turret[] = [];
  decoy: (Actor & { life: number }) | null = null;
  index: MapIndex = emptyIndex();
  time = 0;
  kills = 0;
  level = 1;
  xp = 0;
  xpNext = 5;
  hp = 100;
  maxHp = 100;
  speed = BASE_SPEED;
  fireInterval = 0.45;
  fireCd = 0;
  bulletDamage = 1;
  shots = 1;
  range = BASE_RANGE;
  magnet = 130 * U;
  pickup = 34 * U;
  ranks: Ranks = {};
  moving = false;
  aim: number | null = null;
  shake = 0;
  over = false;
  offer: Perk[] | null = null;
  offerId = 0;
  levelId = 'town';
  picking = false;
  preferredZoom = loadZoom();
  playerHurt = 0;
  spawnCd = 0.6;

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

  constructor(map: TownMap) {
    this.map = map;
    this.cam = { x: 0, y: 0, zoom: this.preferredZoom };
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
    this.nudge(this.player, 0.22);
    for (const z of this.zombies) this.nudge(z, z.radius);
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

  update(dt: number): void {
    this.shake = Math.max(0, this.shake - dt * 18);
    for (const z of this.zombies) z.hit = Math.max(0, z.hit - dt);
    this.playerHurt = Math.max(0, this.playerHurt - dt);
    const now = performance.now();
    this.fx = this.fx.filter((f) => now - f.t0 < f.life * 1000);
    this.rings = this.rings.filter((r) => now - r.t0 < r.life * 1000);

    if (this.editing || this.offer || this.over || this.picking) {
      this.moving = false;
      input.dash = false;
      this.followCamera(dt, true);
      return;
    }

    this.time += dt;
    this.movePlayer(dt);
    this.followCamera(dt, false);
    this.updateZombies(dt);
    this.shoot(dt);
    this.tickPerks(dt);
    this.updateBullets(dt);
    this.updateDrops(dt);
    this.spawn(dt);
    this.hazards(dt);
  }

  private followCamera(dt: number, loose: boolean): void {
    if (loose) return;
    const p = gridToWorld(this.player.gx, this.player.gy);
    const k = 1 - Math.pow(0.001, dt);
    this.cam.x += (p.x - this.cam.x) * k;
    this.cam.y += (p.y - this.cam.y) * k;
    this.cam.zoom += (this.preferredZoom - this.cam.zoom) * k;
  }

  setZoom(value: number): void {
    this.preferredZoom = saveZoom(value);
    this.cam.zoom = this.preferredZoom;
  }

  get moveSpeed(): number {
    return this.speed * (1 + (this.hitrunT > 0 ? 0.2 : 0) + (this.medicT > 0 ? 0.3 : 0));
  }

  private movePlayer(dt: number): void {
    let sx = 0;
    let sy = 0;
    if (input.keys.has('KeyW') || input.keys.has('ArrowUp')) sy -= 1;
    if (input.keys.has('KeyS') || input.keys.has('ArrowDown')) sy += 1;
    if (input.keys.has('KeyA') || input.keys.has('ArrowLeft')) sx -= 1;
    if (input.keys.has('KeyD') || input.keys.has('ArrowRight')) sx += 1;
    const len = Math.hypot(sx, sy);
    if (len) this.lastDir = { x: sx / len, y: sy / len };

    this.dashCd = Math.max(0, this.dashCd - dt);
    const wantDash = input.dash;
    input.dash = false;
    if (wantDash && this.rank('dash') && this.dashCd <= 0 && this.dashT <= 0) {
      this.dashT = 0.16;
      this.dashCd = this.rank('dash') >= 2 ? 3 : 4;
      this.dashId += 1;
      this.dashDir = { ...this.lastDir };
      if (this.rank('ghost')) this.decoy = { gx: this.player.gx, gy: this.player.gy, life: 2 };
    }

    if (this.dashT > 0) {
      this.dashT -= dt;
      this.moving = true;
      const v = BASE_SPEED * 4.5 * dt;
      const step = screenDeltaToGrid(this.dashDir.x * v, this.dashDir.y * v);
      this.move(this.player, step.gx, step.gy, 0.22);
      if (this.rank('charge')) {
        for (const z of this.zombies) {
          if (z.hp <= 0 || z.dashHit === this.dashId) continue;
          if (screenDist(z.gx, z.gy, this.player.gx, this.player.gy) > z.hitR + 18 * U) continue;
          z.dashHit = this.dashId;
          this.damage(z, 3);
          const dx = z.gx - this.player.gx;
          const dy = z.gy - this.player.gy;
          this.shove(z, (dx - dy) * HW, (dx + dy) * HH, (z.kind === 'brute' ? 25 : 50) * U);
        }
      }
      return;
    }

    this.moving = len > 0;
    if (!len) return;
    const v = this.moveSpeed * dt;
    const step = screenDeltaToGrid((sx / len) * v, (sy / len) * v);
    this.move(this.player, step.gx, step.gy, 0.22);
  }

  private updateZombies(dt: number): void {
    const scale = 1 + this.time / 80;
    const target = this.decoy ?? this.player;
    for (const z of this.zombies) {
      if (z.slow) z.slow = Math.max(0, z.slow - dt);
      const dx = target.gx - z.gx;
      const dy = target.gy - z.gy;
      let sx = (dx - dy) * HW;
      let sy = (dx + dy) * HH;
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
      const speed = z.speed * (z.slow ? 1 - (z.slowAmt ?? 0) : 1);
      const step = screenDeltaToGrid((sx / len) * speed * dt, (sy / len) * speed * dt);
      this.move(z, step.gx, step.gy, z.radius);
      const touch = screenDist(z.gx, z.gy, this.player.gx, this.player.gy);
      if (touch < z.hitR + 14 * U) {
        this.hurtPlayer((z.kind === 'brute' ? 14 : 8) * dt * Math.min(scale, 2.2));
      }
    }
    this.checkDeath();
  }

  private hurtPlayer(amount: number): void {
    if (this.dashT > 0) return;
    let dmg = amount * (1 - 0.15 * this.rank('skin'));
    if (this.moving) dmg *= 1 - 0.1 * this.rank('dodge');
    this.hp -= dmg;
    this.playerHurt = 0.12;
    this.shake = Math.max(this.shake, 3);
  }

  private checkDeath(): void {
    if (this.hp > 0) return;
    if (this.rank('wind') && !this.windUsed) {
      this.windUsed = true;
      this.hp = this.maxHp * 0.5;
      this.shake = 10;
      this.ring(this.player, 240, '#4cc9ad', 0.6);
      for (const z of this.zombies) {
        if (screenDist(z.gx, z.gy, this.player.gx, this.player.gy) > 240 * U) continue;
        const dx = z.gx - this.player.gx;
        const dy = z.gy - this.player.gy;
        this.shove(z, (dx - dy) * HW, (dx + dy) * HH, 140 * U);
      }
      return;
    }
    this.hp = 0;
    this.over = true;
  }

  private ring(at: Actor, r: number, color: string, life = 0.4): void {
    this.rings.push({ gx: at.gx, gy: at.gy, t0: performance.now(), life, r, color });
  }

  private nearest(from: Actor, maxD: number, skip?: Zombie[]): Zombie | null {
    let best: Zombie | null = null;
    let bestD = maxD;
    for (const z of this.zombies) {
      if (z.hp <= 0 || skip?.includes(z)) continue;
      const d = screenDist(z.gx, z.gy, from.gx, from.gy);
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
    return (this.range / BULLET_SPEED) * 1.27;
  }

  private makeBullet(from: Actor, ang: number, kind: Bullet['kind'] = 'shot', life = this.bulletLife): Bullet {
    const crit = kind === 'shot' && Math.random() < 0.1 * this.rank('crit');
    const vel = screenDeltaToGrid(Math.cos(ang) * BULLET_SPEED, Math.sin(ang) * BULLET_SPEED);
    const nose = screenDeltaToGrid(Math.cos(ang) * 18 * U, Math.sin(ang) * 18 * U);
    return {
      gx: from.gx + nose.gx,
      gy: from.gy + nose.gy,
      vx: vel.gx,
      vy: vel.gy,
      life,
      damage: this.bulletDamage * (crit ? 2 : 1),
      kind,
      crit,
      pierce: kind === 'shot' ? this.rank('pierce') : 0,
      bounces: kind === 'shot' ? this.rank('rico') : 0,
      hits: [],
    };
  }

  private shoot(dt: number): void {
    this.fireCd -= dt;
    const best = this.nearest(this.player, this.range);
    if (!best) {
      this.aim = null;
      return;
    }
    const base = this.angleTo(this.player, best);
    this.aim = base;
    if (this.fireCd > 0) return;
    this.fireCd = this.fireInterval;
    const spread = 0.14;
    const mid = (this.shots - 1) / 2;
    for (let i = 0; i < this.shots; i++) this.bullets.push(this.makeBullet(this.player, base + (i - mid) * spread));
    this.fx.push({
      name: 'muzzle_flash',
      gx: this.player.gx,
      gy: this.player.gy,
      t0: performance.now(),
      life: 8 / 24,
      angle: this.aim,
    });
  }

  private tickPerks(dt: number): void {
    if (this.rank('regen')) this.hp = Math.min(this.maxHp, this.hp + this.rank('regen') * dt);
    this.hitrunT = Math.max(0, this.hitrunT - dt);
    this.medicT = Math.max(0, this.medicT - dt);
    if (this.decoy) {
      this.decoy.life -= dt;
      if (this.decoy.life <= 0) this.decoy = null;
    }

    if (this.rank('orbit')) {
      this.sawAngle += 3.2 * dt;
      for (const z of this.zombies) z.sawCd = Math.max(0, (z.sawCd ?? 0) - dt);
      for (const blade of this.blades()) {
        for (const z of this.zombies) {
          if (z.hp <= 0 || (z.sawCd ?? 0) > 0) continue;
          if (screenDist(blade.gx, blade.gy, z.gx, z.gy) > z.hitR + 10 * U) continue;
          z.sawCd = 0.35;
          this.damage(z, 1 + this.bulletDamage);
        }
      }
    }

    if (this.rank('storm')) {
      this.stormCd -= dt;
      if (this.stormCd <= 0) {
        this.stormCd = 8;
        for (let i = 0; i < 16; i++) this.bullets.push(this.makeBullet(this.player, (i / 16) * Math.PI * 2));
        this.ring(this.player, 90, '#ff9a3c', 0.3);
      }
    }

    if (this.rank('sentry')) {
      this.sentryCd -= dt;
      if (this.sentryCd <= 0) {
        this.sentryCd = 20;
        this.turrets.push({ gx: this.player.gx, gy: this.player.gy, life: this.rank('sentry') >= 2 ? 12 : 8, cd: 0.3, aim: 0 });
      }
    }
    for (const t of this.turrets) {
      t.life -= dt;
      t.cd -= dt;
      const z = this.nearest(t, this.range);
      if (!z) continue;
      t.aim = this.angleTo(t, z);
      if (t.cd <= 0) {
        t.cd = 0.5;
        this.bullets.push(this.makeBullet(t, t.aim));
      }
    }
    this.turrets = this.turrets.filter((t) => t.life > 0);

    if (this.rank('nova')) {
      this.novaCd -= dt;
      if (this.novaCd <= 0) {
        this.novaCd = 12;
        this.ring(this.player, 600, '#9fd8ff', 0.7);
        for (const z of this.zombies) {
          if (screenDist(z.gx, z.gy, this.player.gx, this.player.gy) > 600 * U) continue;
          z.slow = 2;
          z.slowAmt = Math.max(z.slowAmt ?? 0, 0.5);
        }
      }
    }
  }

  /** Buzzsaw blade positions around the player. */
  blades(): Actor[] {
    const n = this.rank('orbit');
    const out: Actor[] = [];
    for (let i = 0; i < n; i++) {
      const a = this.sawAngle + (i / n) * Math.PI * 2;
      const d = screenDeltaToGrid(Math.cos(a) * 62 * U, Math.sin(a) * 62 * U * 0.55);
      out.push({ gx: this.player.gx + d.gx, gy: this.player.gy + d.gy });
    }
    return out;
  }

  private updateBullets(dt: number): void {
    for (const b of this.bullets) {
      b.gx += b.vx * dt;
      b.gy += b.vy * dt;
      b.life -= dt;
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
    this.damage(z, b.damage);
    if (b.crit) this.fx.push({ name: 'hit_flash', gx: z.gx, gy: z.gy, t0: performance.now(), life: 8 / 20 });
    if (b.kind === 'shot') {
      const frost = this.rank('frost');
      if (frost) {
        z.slow = 1.5;
        z.slowAmt = Math.max(z.slowAmt ?? 0, frost >= 2 ? 0.5 : 0.3);
      }
      const stop = this.rank('stop');
      if (stop && z.hp > 0) {
        this.shove(z, (b.vx - b.vy) * HW, (b.vx + b.vy) * HH, 14 * U * stop * (z.kind === 'brute' ? 0.5 : 1));
      }
      const blast = this.rank('explode');
      if (blast) this.explode(z, b.damage * 0.5, blast >= 2 ? 80 : 55);
      if (b.crit && wasSlow && this.rank('shatter')) {
        for (let i = 0; i < 6; i++) {
          const shard = this.makeBullet(z, (i / 6) * Math.PI * 2 + Math.random() * 0.5, 'shard', 0.28);
          shard.hits.push(z);
          this.bullets.push(shard);
        }
        this.ring(z, 50, '#9fd8ff', 0.3);
      }
    }
    if (this.rank('exec') && z.hp > 0 && z.hp < z.maxHp * 0.15) {
      z.executed = true;
      this.damage(z, z.hp + 1);
    }

    if (b.pierce > 0) {
      b.pierce -= 1;
    } else if (b.bounces > 0) {
      b.bounces -= 1;
      const next = this.nearest(z, 260 * U, b.hits);
      if (!next) {
        b.life = 0;
        return;
      }
      const ang = this.angleTo(z, next);
      const vel = screenDeltaToGrid(Math.cos(ang) * BULLET_SPEED, Math.sin(ang) * BULLET_SPEED);
      b.gx = z.gx;
      b.gy = z.gy;
      b.vx = vel.gx;
      b.vy = vel.gy;
      b.life = Math.max(b.life, 0.4);
    } else {
      b.life = 0;
    }
  }

  private explode(center: Zombie, dmg: number, r: number): void {
    this.ring(center, r, '#f0563f', 0.3);
    for (const o of this.zombies) {
      if (o === center || o.hp <= 0) continue;
      if (screenDist(o.gx, o.gy, center.gx, center.gy) < r * U + o.hitR * 0.5) this.damage(o, dmg);
    }
  }

  private damage(z: Zombie, amount: number): void {
    if (z.hp <= 0) return;
    z.hp -= amount;
    z.hit = 0.08;
    if (z.hp <= 0) this.kill(z);
  }

  private kill(z: Zombie): void {
    if (z.hp < -50) return;
    z.hp = -999;
    this.kills += 1;
    const brute = z.kind === 'brute';
    this.gems.push({ gx: z.gx, gy: z.gy, value: brute ? (z.executed ? 6 : 3) : 1 });
    if (this.rank('jackpot') && Math.random() < 0.05) this.gems.push({ gx: z.gx - 0.2, gy: z.gy, value: 10, gold: true });
    if (Math.random() < 0.07 + 0.04 * this.rank('lucky')) {
      this.pickups.push({ gx: z.gx + 0.2, gy: z.gy, heal: this.rank('medic') ? 40 : 25 });
    }
    if (this.rank('leech')) this.hp = Math.min(this.maxHp, this.hp + this.rank('leech'));
    if (this.rank('hitrun')) this.hitrunT = this.rank('hitrun') >= 2 ? 2.5 : 1.5;
    this.fx.push({ name: 'hit_flash', gx: z.gx, gy: z.gy, t0: performance.now(), life: 8 / 20 });
    if (brute) this.shake = 6;
  }

  private updateDrops(dt: number): void {
    const xpMul = 1 + 0.15 * this.rank('xp');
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
      if (screenDist(p.gx, p.gy, this.player.gx, this.player.gy) < 30 * U) {
        this.hp = Math.min(this.maxHp, this.hp + p.heal);
        if (this.rank('medic')) this.medicT = 3;
        p.heal = -1;
      }
    }
    this.pickups = this.pickups.filter((p) => p.heal > 0);
  }

  private gainXp(value: number): void {
    this.xp += value;
    if (this.xp >= this.xpNext && !this.offer) {
      this.xp -= this.xpNext;
      this.level += 1;
      this.xpNext = 4 + this.level * 3;
      this.offer = rollOffer(this.ranks, this.level, this.rank('options') ? 4 : 3);
      this.offerId += 1;
    }
  }

  private spawn(dt: number): void {
    this.spawnCd -= dt;
    if (this.spawnCd > 0 || this.zombies.length > 80) return;
    const interval = Math.max(0.28, 1.15 - this.time / 70);
    this.spawnCd = interval;
    const count = 1 + Math.floor(this.time / 45);
    for (let n = 0; n < count; n++) this.spawnOne();
  }

  private spawnOne(): void {
    const kind = pickKind(this.time);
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
    if (!this.rank('hazmat') && inHazard(this.index, this.player.gx, this.player.gy)) {
      this.hp -= 18 * dt;
      this.playerHurt = 0.1;
      this.checkDeath();
    }
    for (const z of this.zombies) {
      if (inHazard(this.index, z.gx, z.gy)) {
        z.hp -= 10 * dt;
        if (z.hp <= 0) this.kill(z);
      }
    }
    this.zombies = this.zombies.filter((z) => z.hp > 0);
  }

  adoptMap(map: TownMap): void {
    this.map = map;
    this.restart();
    const p = gridToWorld(this.player.gx, this.player.gy);
    this.cam.x = p.x;
    this.cam.y = p.y;
    this.cam.zoom = this.preferredZoom;
  }

  restart(): void {
    this.rebuild();
    this.zombies = [];
    this.bullets = [];
    this.gems = [];
    this.pickups = [];
    this.fx = [];
    this.rings = [];
    this.turrets = [];
    this.decoy = null;
    this.time = 0;
    this.kills = 0;
    this.level = 1;
    this.xp = 0;
    this.xpNext = 5;
    this.hp = 100;
    this.maxHp = 100;
    this.speed = BASE_SPEED;
    this.fireInterval = 0.45;
    this.fireCd = 0;
    this.bulletDamage = 1;
    this.shots = 1;
    this.range = BASE_RANGE;
    this.magnet = 130 * U;
    this.pickup = 34 * U;
    this.ranks = {};
    this.sawAngle = 0;
    this.dashT = 0;
    this.dashCd = 0;
    this.hitrunT = 0;
    this.medicT = 0;
    this.stormCd = 8;
    this.sentryCd = 3;
    this.novaCd = 12;
    this.windUsed = false;
    this.over = false;
    this.offer = null;
    this.placePlayer();
  }

  choose(perk: Perk): void {
    this.ranks[perk.id] = this.rank(perk.id) + 1;
    this.applyPerk(perk.id);
    this.offer = null;
    this.gainXp(0);
  }

  /** Perks that change a stat directly; the rest are read from `ranks` where they act. */
  private applyPerk(id: string): void {
    switch (id) {
      case 'damage': this.bulletDamage += 1; break;
      case 'rate': this.fireInterval *= 0.84; break;
      case 'speed': this.speed *= 1.12; break;
      case 'hp': this.maxHp += 30; this.hp = Math.min(this.maxHp, this.hp + 30); break;
      case 'spread': this.shots = Math.min(6, this.shots + 1); break;
      case 'range': this.range *= 1.25; break;
      case 'magnet': this.magnet += 50; this.pickup += 8; break;
      case 'vital': this.hp = Math.min(this.maxHp, this.hp + 35); break;
    }
  }
}

function pickKind(time: number): Zombie['kind'] {
  const r = Math.random();
  if (time > 50 && r < 0.18) return 'brute';
  if (time > 25 && r < 0.45) return 'runner';
  return 'walker';
}

function zombieSpec(kind: Zombie['kind'], time: number): Omit<Zombie, 'gx' | 'gy' | 'phase'> {
  const hpScale = 1 + time / 90;
  if (kind === 'runner') {
    return { kind, hp: 2 * hpScale, maxHp: 2 * hpScale, speed: 145 * (TW / 128), radius: 0.18, hitR: 16 * (TW / 128), color: '#b7c46a', skin: '#d7d39a', scale: 0.85, hit: 0 };
  }
  if (kind === 'brute') {
    return { kind, hp: 12 * hpScale, maxHp: 12 * hpScale, speed: 58 * (TW / 128), radius: 0.32, hitR: 26 * (TW / 128), color: '#3f5c45', skin: '#8d9a78', scale: 1.35, hit: 0 };
  }
  return { kind, hp: 3 * hpScale, maxHp: 3 * hpScale, speed: 78 * (TW / 128), radius: 0.22, hitR: 18 * (TW / 128), color: '#6d8f5e', skin: '#c5c09a', scale: 1, hit: 0 };
}

export async function preloadUsed(map: TownMap): Promise<void> {
  const urls = new Set<string>();
  for (const name of Object.keys(catalog.tiles)) urls.add(groundUrl(name));
  for (let y = 0; y < map.rows; y++) {
    for (let x = 0; x < map.cols; x++) {
      const id = groundTile(map, x, y);
      if (!id.startsWith('mix:')) urls.add(groundUrl(id));
    }
  }
  for (const m of map.marks) urls.add(decalUrl(m.name));
  for (const d of map.decals) {
    const def = catalog.decals[d.name];
    if (def) urls.add(assetUrl('decals', def.file));
  }
  for (const o of map.objects) {
    const def = catalog.objects[o.cat][o.name];
    if (def) urls.add(assetUrl(o.cat, def.file));
  }
  for (const name of ['hit_flash', 'muzzle_flash', 'fire', 'smoke']) {
    const fx = catalog.fx[name];
    if (fx) urls.add(fxUrl(fx));
  }
  urls.add('/assets/icons/@64/medkit.png');
  await Promise.all([...urls].map((u) => loadImage(u)));
}
