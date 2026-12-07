import { catalog, charUrl, facingRow, image, packUrl, PLAYER_H, pieceById, pieceId, tileUrl, type PlayerLook, type ZombieLook } from './catalog';
import { settings } from './settings';
import { boxesOf } from './collision';
import { ART, groundDist, HH, HW, TW, worldToScreen, type View } from './iso';
import { groundAt, objectId } from './mapdata';
import { PERIOD, spreadAlpha, spreadsAt, wallEdgeSet, type Spread } from './terrain';
import type { Camera, Dir, LayerId, ObjCat, Piece } from './types';
import {
  ATTACK_S,
  type Bullet,
  type Corpse,
  type FxBurst,
  BOLT_LIFE,
  type Bolt,
  type Game,
  type Gem,
  type Pickup,
  type Zombie,
} from './game';

export interface Ghost {
  kind: 'object' | 'decal' | 'ground';
  cat?: ObjCat;
  name: string;
  dir: Dir;
  gx: number;
  gy: number;
  ok: boolean;
}

export interface DrawOpts {
  hidden: Set<LayerId>;
  showGrid: boolean;
  showCollision?: boolean;
  hover: { cx: number; cy: number } | null;
  ghost: Ghost | null;
  preview?: { cx: number; cy: number }[] | null;
}

const NONE: DrawOpts = { hidden: new Set(), showGrid: false, hover: null, ghost: null };

type Pt = { x: number; y: number };

function cull(x: number, y: number, w: number, h: number, view: View, margin = 280): boolean {
  return x + w < -margin || y + h < -margin || x > view.w + margin || y > view.h + margin;
}

function diamond(ctx: CanvasRenderingContext2D, screen: (gx: number, gy: number) => Pt, gx: number, gy: number): void {
  const a = screen(gx, gy);
  const b = screen(gx + 1, gy);
  const c = screen(gx + 1, gy + 1);
  const d = screen(gx, gy + 1);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.lineTo(c.x, c.y);
  ctx.lineTo(d.x, d.y);
  ctx.closePath();
}

/** Draw a tileset piece with its anchor (the footprint's north corner) at p. */
function drawPiece(ctx: CanvasRenderingContext2D, def: Piece, p: Pt, zoom: number, view: View | null, margin = 280): void {
  const k = ART * zoom;
  const x = p.x - def.anchor[0] * k;
  const y = p.y - def.anchor[1] * k;
  const w = def.size[0] * k;
  const h = def.size[1] * k;
  if (view && cull(x, y, w, h, view, margin)) return;
  const img = image(tileUrl(def.file));
  if (img) ctx.drawImage(img, x, y, w, h);
}

/** Rows of a ground image that hold the top diamond (its north corner is at the anchor, row 176). */
const TOP_Y = 175;
const TOP_H = 66;

const spreadLayers = new Map<string, HTMLCanvasElement>();

/**
 * A neighbour's tile, cut to the part that runs onto a cell at (x, y). The neighbour's own image
 * is used at the cell's position: ground art tiles with itself, so it carries straight on over
 * the shared edge. Built once per tile, side and noise phase.
 */
function spreadLayer(s: Spread, x: number, y: number): HTMLCanvasElement | null {
  const px = ((x % PERIOD) + PERIOD) % PERIOD;
  const py = ((y % PERIOD) + PERIOD) % PERIOD;
  const key = `${catalog.tileset}|${s.id}|${s.dx},${s.dy}|${px},${py}`;
  const hit = spreadLayers.get(key);
  if (hit) return hit;
  const def = pieceById(s.id);
  const img = def ? image(tileUrl(def.file)) : null;
  if (!def || !img || typeof document === 'undefined') return null;
  const w = def.size[0];
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = TOP_H;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  g.drawImage(img, 0, TOP_Y, w, TOP_H, 0, 0, w, TOP_H);
  const data = g.getImageData(0, 0, w, TOP_H);
  const [ax, ay] = def.anchor;
  const hw = w / 2;
  const hh = hw / 2;
  for (let row = 0; row < TOP_H; row++) {
    for (let col = 0; col < w; col++) {
      const i = (row * w + col) * 4 + 3;
      if (!data.data[i]) continue;
      const a = (col + 0.5 - ax) / hw;
      const b = (row + TOP_Y + 0.5 - ay) / hh;
      const u = (a + b) / 2;
      const v = (b - a) / 2;
      if (u < -0.01 || v < -0.01 || u > 1.01 || v > 1.01) {
        data.data[i] = 0;
        continue;
      }
      const cu = Math.min(1, Math.max(0, u));
      const cv = Math.min(1, Math.max(0, v));
      data.data[i] = Math.round(data.data[i] * spreadAlpha(s.style, s.dx, s.dy, cu, cv, px + cu, py + cv));
    }
  }
  g.putImageData(data, 0, 0);
  // A canvas made for reading back stays in main memory; drawn every frame, it would be sent to
  // the GPU every frame. Keep a plain copy instead.
  const out = document.createElement('canvas');
  out.width = w;
  out.height = TOP_H;
  out.getContext('2d')?.drawImage(canvas, 0, 0);
  spreadLayers.set(key, out);
  return out;
}

/** A ground cell: its own tile, then whatever neighbouring terrain runs onto it. */
function drawGround(ctx: CanvasRenderingContext2D, map: Game['map'], x: number, y: number, p: Pt, zoom: number, view: View, walls: Set<string>): void {
  const def = pieceById(groundAt(map, x, y));
  if (!def) return;
  const k = ART * zoom;
  const left = p.x - def.anchor[0] * k;
  const top = p.y - def.anchor[1] * k;
  if (cull(left, top, def.size[0] * k, def.size[1] * k, view, 40)) return;
  drawPiece(ctx, def, p, zoom, null);
  for (const s of spreadsAt(map, x, y, walls)) {
    const layer = spreadLayer(s, x, y);
    if (layer) ctx.drawImage(layer, left, top + TOP_Y * k, layer.width * k, TOP_H * k);
  }
}

/** Sort key of a placed piece: the middle of its collision, or of its footprint when it has none. */
function pieceDepth(cat: ObjCat, id: string, def: Piece, gx: number, gy: number): number {
  const { boxes } = boxesOf(cat, id);
  if (!boxes.length) return gx + gy + (def.footprint[0] + def.footprint[1]) / 2;
  let sum = 0;
  for (const b of boxes) sum += (b.x0 + b.x1) / 2 + (b.y0 + b.y1) / 2;
  return gx + gy + sum / boxes.length;
}

interface Sorted {
  depth: number;
  draw: (ctx: CanvasRenderingContext2D) => void;
}

export function drawWorld(ctx: CanvasRenderingContext2D, game: Game, view: View, opts: DrawOpts = NONE): void {
  const { map, cam } = game;
  const zoom = cam.zoom;
  const sh = settings.shake ? game.shake : 0;
  const shakeX = sh > 0 ? Math.sin(game.clock() * 0.05) * sh : 0;
  const shakeY = sh > 0 ? Math.cos(game.clock() * 0.07) * sh * 0.6 : 0;
  const screen = (gx: number, gy: number) => worldToScreen(gx, gy, cam, view, shakeX, shakeY);
  const now = game.clock();

  ctx.fillStyle = '#0d0e0c';
  ctx.fillRect(0, 0, view.w, view.h);

  // Ground slabs back to front, so each one's front lip covers the one behind.
  if (!opts.hidden.has('ground')) {
    const walls = wallEdgeSet(map);
    for (let sum = 0; sum < map.cols + map.rows; sum++) {
      for (let x = Math.max(0, sum - map.rows + 1); x < Math.min(map.cols, sum + 1); x++) {
        const y = sum - x;
        drawGround(ctx, map, x, y, screen(x, y), zoom, view, walls);
      }
    }
  }

  if (!opts.hidden.has('decals')) {
    for (const d of map.decals) {
      const def = pieceById(pieceId(d.name, d.dir));
      if (def) drawPiece(ctx, def, screen(d.gx, d.gy), zoom, view);
    }
  }

  // Cell lines sit on the ground, under everything standing on it.
  if (opts.showGrid) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= map.cols; i++) {
      const a = screen(i, 0);
      const b = screen(i, map.rows);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (let i = 0; i <= map.rows; i++) {
      const a = screen(0, i);
      const b = screen(map.cols, i);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Attack range: a faint iso circle on the ground around the player, the same
  // ground distance auto-aim uses, so it shows as an ellipse half as tall as wide.
  if (!game.editing) {
    const at = screen(game.player.gx, game.player.gy);
    const r = game.range * zoom;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(at.x, at.y, r, r / 2, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  const batch: Sorted[] = [];
  const u = zoom * (TW / 128);

  for (const o of map.objects) {
    if (opts.hidden.has(o.cat)) continue;
    const id = objectId(o);
    const def = pieceById(id);
    if (!def) continue;
    batch.push({ depth: pieceDepth(o.cat, id, def, o.gx, o.gy), draw: (c) => drawPiece(c, def, screen(o.gx, o.gy), zoom, view, 480) });
  }

  for (const gem of game.gems) {
    batch.push({ depth: gem.gx + gem.gy + 0.2, draw: (c) => drawGem(c, screen(gem.gx, gem.gy), u, now, gem.gold) });
  }
  for (const pick of game.pickups) {
    const at = screen(pick.gx, pick.gy);
    batch.push({ depth: pick.gx + pick.gy + 0.2, draw: (c) => (pick.relic ? drawRelic(c, at, u, now) : pick.boon ? drawRelic(c, at, u, now, true) : drawPickup(c, at, u)) });
  }
  // Bodies stay for the whole run, so skip the ones off screen.
  for (const corpse of game.corpses) {
    const at = screen(corpse.gx, corpse.gy);
    if (cull(at.x, at.y, 0, 0, view, 160 * zoom)) continue;
    batch.push({ depth: corpse.gx + corpse.gy, draw: (c) => drawCorpse(c, corpse, at, zoom, now) });
  }
  for (const z of game.zombies) {
    batch.push({
      depth: z.gx + z.gy,
      draw: (c) => {
        const p = screen(z.gx, z.gy);
        if (!drawSpriteZombie(c, z, p, zoom, now)) drawZombie(c, z, p, zoom, now);
        drawHealth(c, z, p, zoom);
      },
    });
  }
  for (const t of game.turrets) {
    batch.push({ depth: t.gx + t.gy, draw: (c) => drawTurret(c, screen(t.gx, t.gy), u, t.aim, t.life) });
  }
  const decoy = game.decoy;
  if (decoy) {
    batch.push({
      depth: decoy.gx + decoy.gy,
      draw: (c) => {
        c.save();
        c.globalAlpha = 0.35 + 0.25 * Math.min(1, decoy.life);
        drawPlayer(c, game, screen(decoy.gx, decoy.gy), zoom, now);
        c.restore();
      },
    });
  }
  batch.push({
    depth: game.player.gx + game.player.gy,
    draw: (c) => {
      const at = screen(game.player.gx, game.player.gy);
      if (game.wading) drawRipples(c, at, u, now);
      c.save();
      if (game.graceT > 0 && !game.over) c.globalAlpha = Math.floor(now / 110) % 2 ? 0.3 : 1;
      drawPlayer(c, game, at, zoom, now);
      c.restore();
      if (game.reloadT > 0 && !game.over) drawReload(c, at, u, 1 - game.reloadT / game.reloadLen);
    },
  });

  batch.sort((a, b) => a.depth - b.depth);
  for (const item of batch) item.draw(ctx);

  if (!game.editing) drawXray(ctx, game, view, screen, zoom, now, opts);

  for (const b of game.bullets) drawTracer(ctx, b, screen, u, zoom);

  for (const blade of game.blades()) drawBlade(ctx, screen(blade.gx, blade.gy), u, game.sawAngle);

  for (const r of game.rings) {
    const p = screen(r.gx, r.gy);
    const k = Math.min(1, (now - r.t0) / (r.life * 1000));
    const rad = r.r * u * (0.25 + 0.75 * k);
    ctx.save();
    ctx.globalAlpha = 1 - k;
    ctx.strokeStyle = r.color;
    ctx.lineWidth = 4 * zoom;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, rad, rad * 0.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = (1 - k) * 0.2;
    ctx.fillStyle = r.color;
    ctx.fill();
    ctx.restore();
  }

  for (const bolt of game.bolts) drawBolt(ctx, bolt, screen, u, now);

  for (const fx of game.fx) drawBurst(ctx, fx, screen(fx.gx, fx.gy), now, zoom);

  if (opts.showCollision) drawCollision(ctx, game, screen, zoom);

  if (opts.preview && opts.preview.length) {
    ctx.save();
    ctx.fillStyle = 'rgba(120, 190, 255, 0.28)';
    ctx.strokeStyle = 'rgba(150, 214, 255, 0.95)';
    ctx.lineWidth = 1.5;
    for (const cell of opts.preview) {
      if (cell.cx < 0 || cell.cy < 0 || cell.cx >= map.cols || cell.cy >= map.rows) continue;
      diamond(ctx, screen, cell.cx, cell.cy);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  if (opts.hover && opts.hover.cx >= 0 && opts.hover.cy >= 0 && opts.hover.cx < map.cols && opts.hover.cy < map.rows) {
    ctx.save();
    diamond(ctx, screen, opts.hover.cx, opts.hover.cy);
    ctx.fillStyle = 'rgba(255,201,74,0.16)';
    ctx.strokeStyle = 'rgba(255,201,74,0.85)';
    ctx.lineWidth = 1.5;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  if (opts.ghost) drawGhost(ctx, opts.ghost, screen, zoom);
}

// ---------- X-ray: actors seen through what stands in front of them ----------

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface XrayTarget {
  depth: number;
  box: Rect;
  color: string;
  draw: (c: CanvasRenderingContext2D) => void;
}

const XRAY_PLAYER = '120,205,255';
const XRAY_ZOMBIE = '255,96,80';
let xrayBufs: HTMLCanvasElement[] = [];

/**
 * Three scratch canvases at least w by h: silhouette, outline, occluder mask. They hold one
 * figure's box at a time, not the whole view, so each pass touches only the pixels it needs.
 */
function xrayBuffers(w: number, h: number): CanvasRenderingContext2D[] | null {
  if (typeof document === 'undefined') return null;
  if (xrayBufs.length !== 3) xrayBufs = [0, 1, 2].map(() => document.createElement('canvas'));
  const out: CanvasRenderingContext2D[] = [];
  for (const cv of xrayBufs) {
    // Grow in steps so a figure walking around doesn't resize (and clear) them every frame.
    if (cv.width < w || cv.height < h) {
      cv.width = Math.max(cv.width, Math.ceil(w / 64) * 64);
      cv.height = Math.max(cv.height, Math.ceil(h / 64) * 64);
    }
    const g = cv.getContext('2d');
    if (!g) return null;
    out.push(g);
  }
  return out;
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Screen box a standing figure of the given height can cover, with room for its sheet's padding. */
function figureBox(p: Pt, height: number): Rect {
  const h = height * 1.5;
  const w = height * 1.4;
  return { x: p.x - w / 2, y: p.y - h, w, h: h + height * 0.35 };
}

/**
 * The player, and zombies within attack range, where map objects drawn after them cover them:
 * a tinted see-through fill with a bright outline, cut to just the covered pixels.
 */
function drawXray(
  ctx: CanvasRenderingContext2D,
  game: Game,
  view: View,
  screen: (gx: number, gy: number) => Pt,
  zoom: number,
  now: number,
  opts: DrawOpts,
): void {
  const targets: XrayTarget[] = [];
  const pl = game.player;
  if (!game.over) {
    const at = screen(pl.gx, pl.gy);
    targets.push({
      depth: pl.gx + pl.gy,
      box: figureBox(at, PLAYER_H * zoom),
      color: XRAY_PLAYER,
      draw: (c) => drawPlayer(c, game, at, zoom, now),
    });
  }
  for (const z of game.zombies) {
    if (z.hp <= 0 || groundDist(z.gx, z.gy, pl.gx, pl.gy) > game.range) continue;
    const at = screen(z.gx, z.gy);
    targets.push({
      depth: z.gx + z.gy,
      box: figureBox(at, ZOMBIE_H * z.scale * zoom),
      color: XRAY_ZOMBIE,
      draw: (c) => {
        if (!drawSpriteZombie(c, z, at, zoom, now)) drawZombie(c, z, at, zoom, now);
      },
    });
  }
  if (!targets.length) return;

  // Map objects that could stand in front of something.
  const k = ART * zoom;
  const occluders: { depth: number; box: Rect; def: Piece; p: Pt }[] = [];
  for (const o of game.map.objects) {
    if (opts.hidden.has(o.cat)) continue;
    const id = objectId(o);
    const def = pieceById(id);
    if (!def) continue;
    const p = screen(o.gx, o.gy);
    const box = { x: p.x - def.anchor[0] * k, y: p.y - def.anchor[1] * k, w: def.size[0] * k, h: def.size[1] * k };
    if (cull(box.x, box.y, box.w, box.h, view, 0)) continue;
    occluders.push({ depth: pieceDepth(o.cat, id, def, o.gx, o.gy), box, def, p });
  }
  if (!occluders.length) return;

  const dpr = ctx.getTransform().a || 1;
  const line = Math.max(1, 1.6 * zoom * (TW / 128));
  const pad = Math.ceil(line * dpr) + 2;

  for (const t of targets) {
    const front = occluders.filter((o) => o.depth > t.depth && overlaps(o.box, t.box));
    if (!front.length) continue;
    const b = t.box;
    // The box in buffer pixels, with room round it for the outline.
    const bw = Math.ceil(b.w * dpr) + pad * 2;
    const bh = Math.ceil(b.h * dpr) + pad * 2;
    const bufs = xrayBuffers(bw, bh);
    if (!bufs) return;
    const [sil, edge, mask] = bufs as [CanvasRenderingContext2D, CanvasRenderingContext2D, CanvasRenderingContext2D];
    const ox = b.x * dpr - pad;
    const oy = b.y * dpr - pad;
    // Draw in view coordinates, landing in the buffer's corner.
    const prep = (g: CanvasRenderingContext2D) => {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;
      g.clearRect(0, 0, bw, bh);
      g.save();
      g.beginPath();
      g.rect(0, 0, bw, bh);
      g.clip();
      g.setTransform(dpr, 0, 0, dpr, -ox, -oy);
    };
    // Buffer to buffer, pixel for pixel, shifted by (dx, dy).
    const copy = (to: CanvasRenderingContext2D, from: CanvasRenderingContext2D, dx = 0, dy = 0) =>
      to.drawImage(from.canvas, 0, 0, bw, bh, dx, dy, bw, bh);

    // What covers the figure.
    prep(mask);
    for (const o of front) drawPiece(mask, o.def, o.p, zoom, null);
    mask.restore();

    // The figure, flat-tinted.
    prep(sil);
    t.draw(sil);
    sil.globalCompositeOperation = 'source-in';
    sil.fillStyle = `rgb(${t.color})`;
    sil.fillRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
    sil.restore();

    // Its outline: the silhouette nudged every way, less the silhouette itself.
    prep(edge);
    edge.setTransform(1, 0, 0, 1, 0, 0);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      copy(edge, sil, Math.cos(a) * line * dpr, Math.sin(a) * line * dpr);
    }
    edge.globalCompositeOperation = 'destination-out';
    copy(edge, sil);
    // A faint fill inside the outline.
    edge.globalCompositeOperation = 'source-over';
    edge.globalAlpha = 0.3;
    copy(edge, sil);
    edge.globalAlpha = 1;
    // Keep only the covered part.
    edge.globalCompositeOperation = 'destination-in';
    copy(edge, mask);
    edge.restore();

    ctx.save();
    ctx.globalAlpha = t.color === XRAY_PLAYER ? 0.9 : 0.7;
    ctx.drawImage(edge.canvas, 0, 0, bw, bh, ox / dpr, oy / dpr, bw / dpr, bh / dpr);
    ctx.restore();
  }
}

/** Rings spreading on the water round someone wading. */
function drawRipples(ctx: CanvasRenderingContext2D, p: Pt, u: number, now: number): void {
  ctx.save();
  ctx.lineWidth = Math.max(1, 1.6 * u);
  for (let i = 0; i < 3; i++) {
    const t = ((now / 1100 + i / 3) % 1);
    const r = (10 + 26 * t) * u;
    ctx.strokeStyle = `rgba(190,230,235,${0.55 * (1 - t)})`;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, r, r / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

/** Solid boxes in red, hazards in orange, water in blue, the player's radius in light blue. */
function drawCollision(ctx: CanvasRenderingContext2D, game: Game, screen: (gx: number, gy: number) => Pt, zoom: number): void {
  const quad = (b: { x0: number; y0: number; x1: number; y1: number }) => {
    const pts = [screen(b.x0, b.y0), screen(b.x1, b.y0), screen(b.x1, b.y1), screen(b.x0, b.y1)];
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
  };
  ctx.save();
  ctx.lineWidth = 1.5;
  ctx.fillStyle = 'rgba(255,59,59,0.22)';
  ctx.strokeStyle = 'rgba(255,90,90,0.95)';
  for (const b of game.index.boxes) {
    quad(b);
    ctx.fill();
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,160,40,0.22)';
  ctx.strokeStyle = 'rgba(255,170,60,0.95)';
  ctx.setLineDash([5, 4]);
  for (const b of game.index.hazards) {
    quad(b);
    ctx.fill();
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(40,140,255,0.22)';
  ctx.strokeStyle = 'rgba(80,170,255,0.9)';
  ctx.setLineDash([3, 3]);
  for (const b of game.index.water) {
    quad(b);
    ctx.fill();
    ctx.stroke();
  }
  ctx.setLineDash([]);
  const p = screen(game.player.gx, game.player.gy);
  const r = 0.22 * Math.SQRT2 * zoom;
  ctx.strokeStyle = 'rgba(150,214,255,0.95)';
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, r * HW, r * HH, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawGhost(ctx: CanvasRenderingContext2D, ghost: Ghost, screen: (gx: number, gy: number) => Pt, zoom: number): void {
  const def = pieceById(pieceId(ghost.name, ghost.dir));
  if (!def) return;
  ctx.save();
  ctx.globalAlpha = ghost.kind === 'ground' ? 0.75 : 0.6;
  drawPiece(ctx, def, screen(ghost.gx, ghost.gy), zoom, null);
  if (ghost.kind === 'object') {
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = ghost.ok ? 'rgba(120,220,140,0.9)' : 'rgba(230,80,70,0.95)';
    for (let x = 0; x < def.footprint[0]; x++) {
      for (let y = 0; y < def.footprint[1]; y++) {
        diamond(ctx, screen, ghost.gx + x, ghost.gy + y);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

// ---------- Effects ----------

const FX_FPS = 24;

function drawBurst(ctx: CanvasRenderingContext2D, fx: FxBurst, p: Pt, now: number, zoom: number): void {
  const age = (now - fx.t0) / 1000;
  const u = zoom * (TW / 128);
  if (fx.name === 'muzzle_flash') {
    // The player's shooting sheets draw their own flash.
    if (catalog.player?.sheets.RunAttack) return;
    drawMuzzle(ctx, { x: p.x, y: p.y - (fx.lift ?? 18 * (TW / 128)) * zoom }, u, fx.angle ?? 0, age / fx.life);
    return;
  }
  if (fx.name === 'hit_flash') {
    drawSpark(ctx, p, u, age / fx.life);
    return;
  }
  const def = catalog.fx[fx.name];
  if (!def) return;
  const img = image(packUrl(def.file));
  if (!img) return;
  const i = Math.floor(age * FX_FPS);
  if (i < 0 || i >= def.frames) return;
  const [fw, fh] = def.frame_size;
  const k = ART * zoom * (fx.scale ?? 1);
  // Splashes burst from the body, not the feet.
  const lift = (fx.lift ?? 0) * zoom;
  ctx.drawImage(img, i * fw, 0, fw, fh, p.x - def.anchor[0] * k, p.y - lift - def.anchor[1] * k, fw * k, fh * k);
}

/** A small ring over the player's head that fills as the reload finishes. */
function drawReload(ctx: CanvasRenderingContext2D, p: Pt, u: number, t: number): void {
  const y = p.y - (PLAYER_H + 14) * (u / (TW / 128));
  const r = 7 * u;
  ctx.save();
  ctx.lineWidth = 3 * u;
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.beginPath();
  ctx.arc(p.x, y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = '#9fd8ff';
  ctx.beginPath();
  ctx.arc(p.x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * t);
  ctx.stroke();
  ctx.restore();
}

function drawMuzzle(ctx: CanvasRenderingContext2D, p: Pt, u: number, angle: number, t: number): void {
  if (t >= 1) return;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(angle);
  ctx.globalAlpha = 1 - t;
  const len = (16 + 10 * (1 - t)) * u;
  const g = ctx.createRadialGradient(10 * u, 0, 0, 10 * u, 0, len);
  g.addColorStop(0, 'rgba(255,248,210,1)');
  g.addColorStop(0.35, 'rgba(255,196,80,0.9)');
  g.addColorStop(1, 'rgba(255,120,20,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(6 * u, 0);
  ctx.lineTo(10 * u + len, -4 * u);
  ctx.lineTo(10 * u + len, 4 * u);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.arc(10 * u, 0, 6 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSpark(ctx: CanvasRenderingContext2D, p: Pt, u: number, t: number): void {
  if (t >= 1) return;
  ctx.save();
  ctx.translate(p.x, p.y - 22 * u);
  ctx.globalAlpha = 1 - t;
  ctx.strokeStyle = '#ffd27a';
  ctx.lineWidth = 2 * u;
  const r0 = 4 * u + 10 * u * t;
  const r1 = r0 + 7 * u;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.3;
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
  }
  ctx.stroke();
  ctx.restore();
}

function drawGem(ctx: CanvasRenderingContext2D, p: Pt, zoom: number, now: number, gold = false): void {
  const bob = Math.sin(now / 180) * 3 * zoom;
  ctx.save();
  ctx.translate(p.x, p.y + bob);
  if (gold) ctx.scale(1.5, 1.5);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath();
  ctx.ellipse(0, 6 * zoom, 6 * zoom, 3 * zoom, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = gold ? '#ffd24a' : '#8dff72';
  ctx.beginPath();
  ctx.moveTo(0, -9 * zoom);
  ctx.lineTo(6 * zoom, 0);
  ctx.lineTo(0, 8 * zoom);
  ctx.lineTo(-6 * zoom, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** A medkit: white case, red cross. */
function drawPickup(ctx: CanvasRenderingContext2D, p: Pt, u: number): void {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(0, 2 * u, 10 * u, 5 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#eeeae0';
  ctx.strokeStyle = '#6b665c';
  ctx.lineWidth = 1.2 * u;
  ctx.beginPath();
  ctx.roundRect(-9 * u, -16 * u, 18 * u, 14 * u, 2.5 * u);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#d8312a';
  ctx.fillRect(-1.8 * u, -13.5 * u, 3.6 * u, 9 * u);
  ctx.fillRect(-4.5 * u, -10.8 * u, 9 * u, 3.6 * u);
  ctx.restore();
}

/** A boss-bonus lightning strike: a jagged bolt from the sky, then arcs between the zombies it hit. */
function drawBolt(ctx: CanvasRenderingContext2D, bolt: Bolt, screen: (gx: number, gy: number) => Pt, u: number, now: number): void {
  const k = Math.min(1, (now - bolt.t0) / (BOLT_LIFE * 1000));
  const pts = bolt.pts.map((a) => screen(a.gx, a.gy)).map((q) => ({ x: q.x, y: q.y - 22 * u }));
  const first = pts[0];
  if (!first) return;
  // Seeded by the bolt so it keeps its shape while it fades.
  let seed = Math.floor(bolt.t0) % 9973;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  const jag = (a: Pt, b: Pt, steps: number, amp: number) => {
    ctx.moveTo(a.x, a.y);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      ctx.lineTo(a.x + (b.x - a.x) * t + rnd() * amp, a.y + (b.y - a.y) * t + rnd() * amp * 0.4);
    }
    ctx.lineTo(b.x, b.y);
  };
  ctx.save();
  ctx.globalAlpha = 1 - k;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [w, color] of [[7, 'rgba(120,190,255,0.35)'], [2.4, '#eaf6ff']] as const) {
    seed = Math.floor(bolt.t0) % 9973 + 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = w * u;
    ctx.beginPath();
    jag({ x: first.x + rnd() * 30 * u, y: first.y - 260 * u }, first, 7, 26 * u);
    for (let i = 1; i < pts.length; i++) jag(pts[i - 1]!, pts[i]!, 5, 16 * u);
    ctx.stroke();
  }
  ctx.restore();
}

/** An elite's relic (a gold crystal), or the boss's trophy (a red one), bobbing and glowing. */
function drawRelic(ctx: CanvasRenderingContext2D, p: Pt, u: number, now: number, boss = false): void {
  const bob = Math.sin(now / 260) * 3 * u;
  const glow = 0.55 + 0.25 * Math.sin(now / 180);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(0, 2 * u, 11 * u, 5 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.translate(0, -18 * u + bob);
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 26 * u);
  halo.addColorStop(0, boss ? `rgba(255,90,60,${glow})` : `rgba(255,204,46,${glow})`);
  halo.addColorStop(1, boss ? 'rgba(255,90,60,0)' : 'rgba(255,204,46,0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, 26 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = boss ? '#ff5a3c' : '#ffcc2e';
  ctx.strokeStyle = boss ? '#5a0a00' : '#7a4a00';
  ctx.lineWidth = 1.4 * u;
  ctx.beginPath();
  ctx.moveTo(0, -13 * u);
  ctx.lineTo(9 * u, -3 * u);
  ctx.lineTo(0, 13 * u);
  ctx.lineTo(-9 * u, -3 * u);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.beginPath();
  ctx.moveTo(0, -13 * u);
  ctx.lineTo(-9 * u, -3 * u);
  ctx.lineTo(0, -1 * u);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// ---------- Zombies ----------

/** On-screen height of a scale-1 zombie, in world units. Every look is sized to this. */
const ZOMBIE_H = 80;
const WALK_FPS = 15;
const DIE_FPS = 18;
/** Zombie speed the walk animation is timed for; faster ones step faster. */
const WALK_SPEED = 78 * (TW / 128);

/** Sheet rows face clockwise from east, in screen space. */

/** Tinted sheet cells, by sheet, filter and cell; the oldest go first past TINT_CELLS. */
const tintCells = new Map<string, HTMLCanvasElement>();
const TINT_CELLS = 400;

/**
 * One sheet cell with a canvas filter applied, drawn once and kept. Drawing through `ctx.filter`
 * every frame renders each figure through a layer of its own, which with a crowd of hit or
 * frozen zombies costs more than the rest of the frame put together.
 */
function tintCell(img: HTMLImageElement, url: string, tint: string, sx: number, sy: number, c: number): HTMLCanvasElement | null {
  const key = `${url}|${tint}|${sx},${sy}`;
  const hit = tintCells.get(key);
  if (hit) {
    // Most recently used last, so eviction takes the stalest.
    tintCells.delete(key);
    tintCells.set(key, hit);
    return hit;
  }
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = c;
  canvas.height = c;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.filter = tint;
  g.drawImage(img, sx, sy, c, c, 0, 0, c, c);
  tintCells.set(key, canvas);
  if (tintCells.size > TINT_CELLS) tintCells.delete(tintCells.keys().next().value!);
  return canvas;
}

/** Draw one sheet frame with the figure's feet at p, through a canvas filter if given. False if the sheet hasn't loaded yet. */
function drawFrame(ctx: CanvasRenderingContext2D, look: { cell: number; foot: [number, number] }, url: string, frame: number, face: number, p: Pt, k: number, tint?: string): boolean {
  const img = image(url);
  if (!img) return false;
  const c = look.cell;
  const sx = frame * c;
  const sy = facingRow(face) * c;
  const x = p.x - look.foot[0] * k;
  const y = p.y - look.foot[1] * k;
  const cell = tint ? tintCell(img, url, tint, sx, sy, c) : null;
  if (cell) ctx.drawImage(cell, x, y, c * k, c * k);
  else ctx.drawImage(img, sx, sy, c, c, x, y, c * k, c * k);
  return true;
}

/** Sheet pixels to screen pixels for a look, so all looks stand the same height at one scale. */
function lookScale(look: ZombieLook, scale: number, zoom: number): number {
  return ((ZOMBIE_H * scale) / Math.max(1, look.height)) * zoom;
}

function drawSpriteZombie(ctx: CanvasRenderingContext2D, z: Zombie, p: Pt, zoom: number, now: number): boolean {
  const look = z.look ? catalog.looks[z.look] : undefined;
  if (!look) return false;
  const k = lookScale(look, z.scale, zoom);
  const face = z.face ?? Math.PI / 2;
  let file: string | undefined;
  let frame: number;
  if ((z.swing ?? 0) > 0) {
    file = look.attack[z.attack ?? 0] ?? look.attack[0];
    frame = Math.min(look.frames - 1, Math.floor((1 - (z.swing ?? 0) / ATTACK_S) * look.frames));
  } else {
    file = look.walk[0];
    const pace = Math.max(0.6, Math.min(2.2, z.speed / WALK_SPEED)) * (z.slow ? 1 - (z.slowAmt ?? 0) : 1);
    frame = Math.floor((now / 1000 + z.phase) * WALK_FPS * pace) % look.frames;
  }
  if (!file) return false;
  const tint =
    z.hit > 0 ? 'brightness(2.2)'
    : (z.slow ?? 0) > 0 ? 'sepia(1) hue-rotate(160deg) saturate(2.5)'
    : (z.rush ?? 0) > 0 ? 'hue-rotate(250deg) saturate(1.8)'
    : undefined;
  const big = z.kind === 'elite' || z.kind === 'boss';
  if (big) {
    ctx.save();
    const glow = z.kind === 'boss' ? '255,90,60' : '192,92,255';
    const s = z.scale * zoom * (TW / 128);
    ctx.strokeStyle = `rgba(${glow},${0.35 + 0.2 * Math.sin(now / 180 + z.phase)})`;
    ctx.lineWidth = 2.5 * zoom;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + 2, 16 * s, 8 * s, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  return drawFrame(ctx, look, packUrl(file), frame, face, p, k, tint);
}

function drawHealth(ctx: CanvasRenderingContext2D, z: Zombie, p: Pt, zoom: number): void {
  const big = z.kind === 'elite' || z.kind === 'boss';
  if (!big && !(z.kind === 'brute' && z.hp < z.maxHp)) return;
  const s = z.scale * zoom * (TW / 128);
  const w = (big ? 30 : 18) * s * 0.9;
  const y = p.y - (ZOMBIE_H * z.scale + 10) * zoom;
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(p.x - w / 2 - 1, y - 1, w + 2, 5 * zoom + 2);
  ctx.fillStyle = z.kind === 'boss' ? '#ff5a3c' : z.kind === 'elite' ? '#c05cff' : '#a6ff3d';
  ctx.fillRect(p.x - w / 2, y, w * Math.max(0, z.hp / z.maxHp), 5 * zoom);
}

function drawCorpse(ctx: CanvasRenderingContext2D, c: Corpse, p: Pt, zoom: number, now: number): void {
  const look = catalog.looks[c.look];
  const file = look?.die[c.die] ?? look?.die[0];
  if (!look || !file) return;
  const age = now - c.t0;
  const frame = Math.min(look.frames - 1, Math.floor((age / 1000) * DIE_FPS));
  drawFrame(ctx, look, packUrl(file), frame, c.face, p, lookScale(look, c.scale, zoom));
}

/** Stand-in while a zombie's sheet is still loading. */
function drawZombie(ctx: CanvasRenderingContext2D, z: Zombie, p: Pt, zoom: number, now: number): void {
  const bob = Math.sin(now / 140 + z.phase) * 2 * zoom;
  const s = z.scale * zoom * (TW / 128);
  ctx.save();
  ctx.translate(p.x, p.y + bob);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.ellipse(0, 2, 12 * s, 6 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  const flash = z.hit > 0;
  ctx.fillStyle = flash ? '#f4f1e4' : z.color;
  ctx.beginPath();
  ctx.ellipse(0, -16 * s, 9 * s, 12 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = flash ? '#fff' : z.skin;
  ctx.beginPath();
  ctx.arc(0, -28 * s, 7 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ---------- Player and gear ----------

const RUN_FPS = 18;
const SHOOT_FPS = 15;
const IDLE_FPS = 10;
const PLAYER_DIE_FPS = 15;
/** Player speed the run animation is timed for. */
const RUN_SPEED = 220 * (TW / 128);
const WALK_FPS_P = 15;
/**
 * Below half of full speed (a part-pushed thumbstick) the player walks instead of running.
 * The gap between the two thresholds keeps a wobbling thumb from flicking between them.
 */
const WALK_ENTER = 0.45;
const WALK_EXIT = 0.55;
/** Player speed the walk animation is timed for. */
const PLAYER_WALK_SPEED = RUN_SPEED * 0.3;
/**
 * The player's stride, carried from frame to frame: frames advance by elapsed time times the
 * current pace, so a change of speed or sheet carries on mid-stride instead of jumping.
 */
const gait = { last: 0, phase: 0, moving: false, walking: false };

function stride(now: number, fps: number, pace: number, n: number): number {
  // The decoy draws the player too: only step once per rendered frame.
  if (now !== gait.last) {
    const dt = Math.min(0.1, Math.max(0, (now - gait.last) / 1000));
    gait.phase = (gait.phase + (dt * fps * pace) / n) % 1;
    gait.last = now;
  }
  return Math.floor(gait.phase * n) % n;
}
/** Idle loops cycle through these, so the player fidgets now and then. */
const IDLES = ['Idle', 'Idle', 'Idle2', 'Idle', 'Idle', 'Idle3'];

/** Which sheet and frame the player shows: legs follow the movement, the body faces the aim. */
function playerPose(look: PlayerLook, game: Game, now: number): { sheet: string; frame: number } {
  const n = look.frames;
  const t = now / 1000;
  if (game.over && game.diedAt) {
    return { sheet: 'Die', frame: Math.min(n - 1, Math.floor(((now - game.diedAt) / 1000) * PLAYER_DIE_FPS)) };
  }
  const shooting = game.aim !== null;
  const has = (name: string) => !!look.sheets[name];
  if (game.moving) {
    const move = Math.atan2(game.lastDir.y, game.lastDir.x);
    let rel = move - game.face;
    rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    const a = Math.abs(rel);
    // Clockwise from the facing, on screen, is the figure's right.
    let sheet = a <= Math.PI / 4 + 0.01 ? 'Run' : a >= (3 * Math.PI) / 4 - 0.01 ? 'RunBackwards' : rel > 0 ? 'StrafeRight' : 'StrafeLeft';
    if (!has(sheet)) sheet = 'Run';
    const speed = game.moveSpeed * game.throttle;
    if (!gait.moving) {
      gait.moving = true;
      gait.phase = 0;
      gait.last = now;
      gait.walking = game.throttle < 0.5;
    } else {
      gait.walking = game.throttle < (gait.walking ? WALK_EXIT : WALK_ENTER);
    }
    // The walk sheet only steps forward, so slow strafing and backing up keep their own sheets.
    if (gait.walking && game.dashT <= 0 && sheet === 'Run' && has('Walk')) {
      const pace = Math.max(0.5, Math.min(1.8, speed / PLAYER_WALK_SPEED));
      return { sheet: 'Walk', frame: stride(now, WALK_FPS_P, pace, n) };
    }
    if (shooting && has(`${sheet}Attack`)) sheet = `${sheet}Attack`;
    const pace = Math.max(0.6, Math.min(2, speed / RUN_SPEED));
    return { sheet, frame: stride(now, RUN_FPS, pace, n) };
  }
  gait.moving = false;
  if (shooting && has('Attack1')) return { sheet: 'Attack1', frame: Math.floor(t * SHOOT_FPS) % n };
  const loop = Math.floor((t * IDLE_FPS) / n);
  const idle = IDLES[loop % IDLES.length] ?? 'Idle';
  return { sheet: has(idle) ? idle : 'Idle', frame: Math.floor(t * IDLE_FPS) % n };
}

function drawPlayer(ctx: CanvasRenderingContext2D, game: Game, p: Pt, zoom: number, now: number): void {
  const look = catalog.player;
  if (look) {
    const pose = playerPose(look, game, now);
    const file = look.sheets[pose.sheet] ?? look.sheets.Idle;
    const u = zoom * (TW / 128);
    if (game.dashT > 0) {
      ctx.strokeStyle = 'rgba(98,180,242,0.6)';
      ctx.lineWidth = 4 * u;
      ctx.beginPath();
      ctx.moveTo(p.x - game.dashDir.x * 30 * u, p.y - 16 * u - game.dashDir.y * 30 * u);
      ctx.lineTo(p.x, p.y - 16 * u);
      ctx.stroke();
    }
    const k = (PLAYER_H / Math.max(1, look.height)) * zoom;
    const tint = game.playerHurt > 0 ? 'brightness(2.2)' : undefined;
    const ok = file ? drawFrame(ctx, look, charUrl(file), pose.frame, game.face, p, k, tint) : false;
    if (ok) return;
  }
  drawPlayerShape(ctx, game, p, zoom, now);
}

/** Stand-in while the player's sheets are still loading. */
function drawPlayerShape(ctx: CanvasRenderingContext2D, game: Game, p: Pt, zoom: number, now: number): void {
  const bob = Math.sin(now / 160) * (game.moving ? 2 : 0.4) * zoom * (TW / 128);
  const u = zoom * (TW / 128);
  ctx.save();
  ctx.translate(p.x, p.y + bob);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(0, 2, 12 * u, 6 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  if (game.aim) {
    ctx.strokeStyle = 'rgba(255,224,138,0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -18 * u);
    ctx.lineTo(Math.cos(game.aim) * 26 * u, Math.sin(game.aim) * 26 * u - 10 * u);
    ctx.stroke();
  }
  if (game.dashT > 0) {
    ctx.strokeStyle = 'rgba(98,180,242,0.6)';
    ctx.lineWidth = 4 * u;
    ctx.beginPath();
    ctx.moveTo(-game.dashDir.x * 30 * u, -16 * u - game.dashDir.y * 30 * u);
    ctx.lineTo(0, -16 * u);
    ctx.stroke();
  }
  const hurt = game.playerHurt > 0;
  ctx.fillStyle = hurt ? '#f2d2c4' : '#d4653a';
  ctx.beginPath();
  ctx.ellipse(0, -16 * u, 8 * u, 11 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = hurt ? '#fff' : '#e6b089';
  ctx.beginPath();
  ctx.arc(0, -28 * u, 6.5 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2c241c';
  ctx.fillRect(-5 * u, -34 * u, 10 * u, 3 * u);
  ctx.restore();
}

function drawBlade(ctx: CanvasRenderingContext2D, p: Pt, u: number, spin: number): void {
  ctx.save();
  ctx.translate(p.x, p.y - 14 * u);
  ctx.rotate(spin * 4);
  ctx.fillStyle = '#d9dde3';
  ctx.strokeStyle = '#6b7380';
  ctx.lineWidth = 1.5 * u;
  ctx.beginPath();
  for (let i = 0; i < 12; i++) {
    const r = (i % 2 ? 6 : 10) * u;
    const a = (i / 12) * Math.PI * 2;
    if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#6b7380';
  ctx.beginPath();
  ctx.arc(0, 0, 2.5 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawTurret(ctx: CanvasRenderingContext2D, p: Pt, u: number, aim: number, life: number): void {
  ctx.save();
  ctx.translate(p.x, p.y);
  if (life < 1.5) ctx.globalAlpha = 0.4 + 0.6 * Math.abs(Math.sin(life * 10));
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(0, 2, 13 * u, 6.5 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#4a4f57';
  ctx.fillRect(-9 * u, -10 * u, 18 * u, 10 * u);
  ctx.fillStyle = '#b394ff';
  ctx.beginPath();
  ctx.arc(0, -14 * u, 7 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#2c2f35';
  ctx.lineWidth = 3.5 * u;
  ctx.beginPath();
  ctx.moveTo(0, -14 * u);
  ctx.lineTo(Math.cos(aim) * 16 * u, -14 * u + Math.sin(aim) * 16 * u);
  ctx.stroke();
  ctx.restore();
}

/** A thin streak: bright hot head, tail fading back along the flight path. */
function drawTracer(
  ctx: CanvasRenderingContext2D,
  b: Bullet,
  screen: (gx: number, gy: number) => { x: number; y: number },
  u: number,
  zoom: number,
): void {
  // Bullets fly at gun height: drawn `lift` above the ground point they hit from.
  const lift = b.lift * zoom;
  const head = screen(b.gx, b.gy);
  head.y -= lift;
  const tailT = Math.min(b.age, b.kind === 'shard' ? 0.025 : b.crit ? 0.075 : 0.06);
  const tail = screen(b.gx - b.vx * tailT, b.gy - b.vy * tailT);
  tail.y -= lift;
  const color = b.kind === 'shard' ? '159,216,255' : b.crit ? '255,138,60' : '255,206,110';
  const width = (b.crit ? 2.6 : b.kind === 'shard' ? 1.4 : 1.8) * u;

  ctx.save();
  ctx.lineCap = 'round';
  if (tail.x !== head.x || tail.y !== head.y) {
    const grad = ctx.createLinearGradient(tail.x, tail.y, head.x, head.y);
    grad.addColorStop(0, `rgba(${color},0)`);
    grad.addColorStop(1, `rgba(${color},0.9)`);
    // Soft glow under a hot core.
    ctx.strokeStyle = grad;
    ctx.lineWidth = width * 2.4;
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.moveTo(tail.x, tail.y);
    ctx.lineTo(head.x, head.y);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  ctx.fillStyle = '#fff6dc';
  ctx.beginPath();
  ctx.arc(head.x, head.y, width * 0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export type { Bullet, Gem, Pickup };
