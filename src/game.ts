import { assetUrl, catalog, decalUrl, fxUrl, groundUrl, loadImage } from './catalog';
import { gridToWorld, HH, HW, screenDeltaToGrid, screenDist, TW } from './iso';
import { groundTile } from './mapdata';
import { fits, indexMap, type MapIndex } from './mapdata';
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
}

export interface Bullet extends Actor {
  vx: number;
  vy: number;
  life: number;
  damage: number;
}

export interface Gem extends Actor {
  value: number;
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

export interface Upgrade {
  id: string;
  name: string;
  desc: string;
  apply: (game: Game) => void;
}

export const input = {
  keys: new Set<string>(),
  x: 0,
  y: 0,
};

const UPGRADES: Upgrade[] = [
  { id: 'damage', name: 'Hollow points', desc: '+1 bullet damage', apply: (g) => { g.bulletDamage += 1; } },
  { id: 'rate', name: 'Trigger job', desc: 'Shoot faster', apply: (g) => { g.fireInterval *= 0.84; } },
  { id: 'speed', name: 'Boots', desc: 'Move faster', apply: (g) => { g.speed *= 1.12; } },
  { id: 'hp', name: 'Field dressing', desc: '+30 max health and heal', apply: (g) => { g.maxHp += 30; g.hp = Math.min(g.maxHp, g.hp + 30); } },
  { id: 'spread', name: 'Fan fire', desc: '+1 projectile', apply: (g) => { g.shots = Math.min(6, g.shots + 1); } },
  { id: 'range', name: 'Long barrel', desc: '+25% range', apply: (g) => { g.range *= 1.25; } },
  { id: 'magnet', name: 'Greedy', desc: 'Pull xp from farther away', apply: (g) => { g.magnet += 50; g.pickup += 8; } },
  { id: 'vital', name: 'Adrenaline', desc: 'Heal 35 health', apply: (g) => { g.hp = Math.min(g.maxHp, g.hp + 35); } },
];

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
  index: MapIndex = { solid: new Set(), spikes: new Set() };
  time = 0;
  kills = 0;
  level = 1;
  xp = 0;
  xpNext = 5;
  hp = 100;
  maxHp = 100;
  speed = 220 * (TW / 128);
  fireInterval = 0.45;
  fireCd = 0;
  bulletDamage = 1;
  shots = 1;
  range = 320 * (TW / 128);
  magnet = 130 * (TW / 128);
  pickup = 34 * (TW / 128);
  moving = false;
  aim: number | null = null;
  shake = 0;
  over = false;
  offer: Upgrade[] | null = null;
  offerId = 0;
  devHint = false;
  levelId = 'town';
  picking = false;
  preferredZoom = loadZoom();

  constructor(map: TownMap) {
    this.map = map;
    this.cam = { x: 0, y: 0, zoom: this.preferredZoom };
    this.rebuild();
    this.placePlayer();
    const p = gridToWorld(this.player.gx, this.player.gy);
    this.cam.x = p.x;
    this.cam.y = p.y;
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
      if (fits(gx, gy, 0.22, this.index.solid, this.map.cols, this.map.rows)) {
        this.player.gx = gx;
        this.player.gy = gy;
        return;
      }
    }
  }

  private nudge(ent: Actor, radius: number): void {
    if (fits(ent.gx, ent.gy, radius, this.index.solid, this.map.cols, this.map.rows)) return;
    for (let rad = 0.4; rad < 10; rad += 0.4) {
      for (let a = 0; a < 10; a++) {
        const gx = ent.gx + Math.cos((a / 10) * Math.PI * 2) * rad;
        const gy = ent.gy + Math.sin((a / 10) * Math.PI * 2) * rad;
        if (fits(gx, gy, radius, this.index.solid, this.map.cols, this.map.rows)) {
          ent.gx = gx;
          ent.gy = gy;
          return;
        }
      }
    }
  }

  private move(ent: Actor, dgx: number, dgy: number, radius: number): void {
    const { solid } = this.index;
    const { cols, rows } = this.map;
    if (fits(ent.gx + dgx, ent.gy + dgy, radius, solid, cols, rows)) {
      ent.gx += dgx;
      ent.gy += dgy;
      return;
    }
    if (fits(ent.gx + dgx, ent.gy, radius, solid, cols, rows)) ent.gx += dgx;
    if (fits(ent.gx, ent.gy + dgy, radius, solid, cols, rows)) ent.gy += dgy;
  }

  update(dt: number): void {
    this.shake = Math.max(0, this.shake - dt * 18);
    for (const z of this.zombies) z.hit = Math.max(0, z.hit - dt);
    this.playerHurt = Math.max(0, this.playerHurt - dt);
    const now = performance.now();
    this.fx = this.fx.filter((f) => now - f.t0 < f.life * 1000);

    if (this.editing || this.offer || this.over || this.picking) {
      this.moving = false;
      this.followCamera(dt, true);
      return;
    }

    this.time += dt;
    this.movePlayer(dt);
    this.followCamera(dt, false);
    this.updateZombies(dt);
    this.shoot(dt);
    this.updateBullets(dt);
    this.updateDrops(dt);
    this.spawn(dt);
    this.hazards(dt);
  }

  playerHurt = 0;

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

  private movePlayer(dt: number): void {
    let sx = 0;
    let sy = 0;
    if (input.keys.has('KeyW') || input.keys.has('ArrowUp')) sy -= 1;
    if (input.keys.has('KeyS') || input.keys.has('ArrowDown')) sy += 1;
    if (input.keys.has('KeyA') || input.keys.has('ArrowLeft')) sx -= 1;
    if (input.keys.has('KeyD') || input.keys.has('ArrowRight')) sx += 1;
    const len = Math.hypot(sx, sy);
    this.moving = len > 0;
    if (!len) return;
    const step = screenDeltaToGrid((sx / len) * this.speed * dt, (sy / len) * this.speed * dt);
    this.move(this.player, step.gx, step.gy, 0.22);
  }

  private updateZombies(dt: number): void {
    const scale = 1 + this.time / 80;
    for (const z of this.zombies) {
      const dx = this.player.gx - z.gx;
      const dy = this.player.gy - z.gy;
      let sx = (dx - dy) * HW;
      let sy = (dx + dy) * HH;
      for (const o of this.zombies) {
        if (o === z) continue;
        const dist = screenDist(z.gx, z.gy, o.gx, o.gy);
        if (dist > 0 && dist < 36 * (TW / 128)) {
          const odx = z.gx - o.gx;
          const ody = z.gy - o.gy;
          sx += ((odx - ody) * HW / dist) * 40 * (TW / 128);
          sy += ((odx + ody) * HH / dist) * 40 * (TW / 128);
        }
      }
      const len = Math.hypot(sx, sy) || 1;
      const step = screenDeltaToGrid((sx / len) * z.speed * dt, (sy / len) * z.speed * dt);
      this.move(z, step.gx, step.gy, z.radius);
      const touch = screenDist(z.gx, z.gy, this.player.gx, this.player.gy);
      if (touch < z.hitR + 14 * (TW / 128)) {
        this.hp -= (z.kind === 'brute' ? 14 : 8) * dt * Math.min(scale, 2.2);
        this.playerHurt = 0.12;
        this.shake = Math.max(this.shake, 3);
      }
    }
    if (this.hp <= 0) {
      this.hp = 0;
      this.over = true;
    }
  }

  private shoot(dt: number): void {
    this.fireCd -= dt;
    let best: Zombie | null = null;
    let bestD = this.range;
    for (const z of this.zombies) {
      const d = screenDist(z.gx, z.gy, this.player.gx, this.player.gy);
      if (d < bestD) {
        best = z;
        bestD = d;
      }
    }
    if (!best) {
      this.aim = null;
      return;
    }
    const dx = best.gx - this.player.gx;
    const dy = best.gy - this.player.gy;
    const sx = (dx - dy) * HW;
    const sy = (dx + dy) * HH;
    const base = Math.atan2(sy, sx);
    this.aim = base;
    if (this.fireCd > 0) return;
    this.fireCd = this.fireInterval;
    const spread = 0.14;
    const mid = (this.shots - 1) / 2;
    for (let i = 0; i < this.shots; i++) {
      const ang = base + (i - mid) * spread;
      const vel = screenDeltaToGrid(Math.cos(ang) * 740 * (TW / 128), Math.sin(ang) * 740 * (TW / 128));
      const nose = screenDeltaToGrid(Math.cos(ang) * 18 * (TW / 128), Math.sin(ang) * 18 * (TW / 128));
      this.bullets.push({
        gx: this.player.gx + nose.gx,
        gy: this.player.gy + nose.gy,
        vx: vel.gx,
        vy: vel.gy,
        life: 0.55,
        damage: this.bulletDamage,
      });
    }
    this.fx.push({
      name: 'muzzle_flash',
      gx: this.player.gx,
      gy: this.player.gy,
      t0: performance.now(),
      life: 8 / 24,
      angle: this.aim,
    });
  }

  private updateBullets(dt: number): void {
    for (const b of this.bullets) {
      b.gx += b.vx * dt;
      b.gy += b.vy * dt;
      b.life -= dt;
      for (const z of this.zombies) {
        if (screenDist(b.gx, b.gy, z.gx, z.gy) < z.hitR) {
          z.hp -= b.damage;
          z.hit = 0.08;
          b.life = 0;
          if (z.hp <= 0) this.kill(z);
          break;
        }
      }
    }
    this.bullets = this.bullets.filter((b) => b.life > 0);
    this.zombies = this.zombies.filter((z) => z.hp > 0);
  }

  private kill(z: Zombie): void {
    if (z.hp < -50) return;
    z.hp = -999;
    this.kills += 1;
    this.gems.push({ gx: z.gx, gy: z.gy, value: z.kind === 'brute' ? 3 : 1 });
    if (Math.random() < 0.07) this.pickups.push({ gx: z.gx + 0.2, gy: z.gy, heal: 25 });
    this.fx.push({ name: 'hit_flash', gx: z.gx, gy: z.gy, t0: performance.now(), life: 8 / 20 });
    if (z.kind === 'brute') this.shake = 6;
  }

  private updateDrops(dt: number): void {
    this.gems = this.gems.filter((g) => {
      const d = screenDist(g.gx, g.gy, this.player.gx, this.player.gy);
      if (d < this.pickup) {
        this.gainXp(g.value);
        return false;
      }
      if (d < this.magnet) {
        const dx = this.player.gx - g.gx;
        const dy = this.player.gy - g.gy;
        const sx = (dx - dy) * HW;
        const sy = (dx + dy) * HH;
        const len = Math.hypot(sx, sy) || 1;
        const pull = 280 * (TW / 128);
        const delta = screenDeltaToGrid((sx / len) * pull * dt, (sy / len) * pull * dt);
        g.gx += delta.gx;
        g.gy += delta.gy;
      }
      return true;
    });
    for (const p of this.pickups) {
      if (screenDist(p.gx, p.gy, this.player.gx, this.player.gy) < 30 * (TW / 128)) {
        this.hp = Math.min(this.maxHp, this.hp + p.heal);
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
      this.offer = rollUpgrades(this);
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

  spawnCd = 0.6;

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
      if (screenDist(gx, gy, this.player.gx, this.player.gy) < 160 * (TW / 128)) continue;
      if (!fits(gx, gy, spec.radius, this.index.solid, this.map.cols, this.map.rows)) continue;
      this.zombies.push({ ...spec, gx, gy, phase: Math.random() * 6 });
      return;
    }
  }

  private hazards(dt: number): void {
    const px = Math.floor(this.player.gx);
    const py = Math.floor(this.player.gy);
    if (this.index.spikes.has(`${px},${py}`)) {
      this.hp -= 18 * dt;
      this.playerHurt = 0.1;
      if (this.hp <= 0) {
        this.hp = 0;
        this.over = true;
      }
    }
    for (const z of this.zombies) {
      if (this.index.spikes.has(`${Math.floor(z.gx)},${Math.floor(z.gy)}`)) {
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
    this.time = 0;
    this.kills = 0;
    this.level = 1;
    this.xp = 0;
    this.xpNext = 5;
    this.hp = 100;
    this.maxHp = 100;
    this.speed = 220 * (TW / 128);
    this.fireInterval = 0.45;
    this.fireCd = 0;
    this.bulletDamage = 1;
    this.shots = 1;
    this.range = 320 * (TW / 128);
    this.magnet = 130 * (TW / 128);
    this.pickup = 34 * (TW / 128);
    this.over = false;
    this.offer = null;
    this.placePlayer();
  }

  choose(upgrade: Upgrade): void {
    upgrade.apply(this);
    this.offer = null;
    this.gainXp(0);
  }
}

function rollUpgrades(game: Game): Upgrade[] {
  const pool = UPGRADES.filter((u) => u.id !== 'spread' || game.shots < 6);
  const bag = [...pool];
  const out: Upgrade[] = [];
  while (out.length < 3 && bag.length) {
    const i = Math.floor(Math.random() * bag.length);
    const [u] = bag.splice(i, 1);
    if (u) out.push(u);
  }
  return out;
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
