import { assetUrl, catalog, decalUrl, fxUrl, image } from './catalog';
import { HH, HW, TH, TW, worldToScreen, type View } from './iso';
import { cellCorners, wallSpriteName } from './mapdata';
import { buildTileIndex, sharedEdgeAgrees, type EdgeDir } from './terrain';
import { terrainCanvas, terrainEntry } from './terrainDraw';
import type { Camera, LayerId, TownMap } from './types';
import type { Bullet, FxBurst, Game, Gem, Pickup, Zombie } from './game';

export interface Ghost {
  cat?: 'buildings' | 'props' | 'vehicles' | 'camp';
  name: string;
  gx: number;
  gy: number;
  kind: 'object' | 'wall' | 'mark' | 'decal';
  ok: boolean;
  flip?: boolean;
}

export interface DrawOpts {
  hidden: Set<LayerId>;
  showGrid: boolean;
  showCollision?: boolean;
  debugTerrain: boolean;
  hover: { cx: number; cy: number } | null;
  ghost: Ghost | null;
  preview?: { cx: number; cy: number }[] | null;
}

const NONE: DrawOpts = { hidden: new Set(), showGrid: false, debugTerrain: false, hover: null, ghost: null };

function cull(x: number, y: number, w: number, h: number, view: View, margin = 280): boolean {
  return x + w < -margin || y + h < -margin || x > view.w + margin || y > view.h + margin;
}

function diamond(
  ctx: CanvasRenderingContext2D,
  gx: number,
  gy: number,
  cam: Camera,
  view: View,
  shakeX: number,
  shakeY: number,
): void {
  const p = (x: number, y: number) => worldToScreen(x, y, cam, view, shakeX, shakeY);
  const a = p(gx, gy);
  const b = p(gx + 1, gy);
  const c = p(gx + 1, gy + 1);
  const d = p(gx, gy + 1);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.lineTo(c.x, c.y);
  ctx.lineTo(d.x, d.y);
  ctx.closePath();
}

function drawSprite(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  anchorX: number,
  anchorY: number,
  sx: number,
  sy: number,
  zoom: number,
  dw?: number,
  dh?: number,
  flip = false,
): void {
  const w = (dw ?? img.naturalWidth) * zoom;
  const h = (dh ?? img.naturalHeight) * zoom;
  if (!flip) {
    ctx.drawImage(img, sx - anchorX * zoom, sy - anchorY * zoom, w, h);
    return;
  }
  // Mirror around the anchor's vertical line, so the anchor stays on its ground point.
  ctx.save();
  ctx.translate(sx, sy);
  ctx.scale(-1, 1);
  ctx.drawImage(img, -anchorX * zoom, -anchorY * zoom, w, h);
  ctx.restore();
}

/** Screen x of a sprite's left edge, mirrored or not. */
function spriteLeft(def: { size: [number, number]; anchor: [number, number] }, x: number, zoom: number, flip = false): number {
  return x - (flip ? def.size[0] - def.anchor[0] : def.anchor[0]) * zoom;
}

/** A road mark fills one cell's diamond; mirroring it maps the diamond onto itself. */
function drawMark(ctx: CanvasRenderingContext2D, img: HTMLImageElement, top: { x: number; y: number }, zoom: number, flip = false): void {
  if (!flip) {
    ctx.drawImage(img, top.x - HW * zoom, top.y, TW * zoom, TH * zoom);
    return;
  }
  ctx.save();
  ctx.translate(top.x, top.y);
  ctx.scale(-1, 1);
  ctx.drawImage(img, -HW * zoom, 0, TW * zoom, TH * zoom);
  ctx.restore();
}

interface Sorted {
  depth: number;
  draw: (ctx: CanvasRenderingContext2D) => void;
}

export function drawWorld(
  ctx: CanvasRenderingContext2D,
  game: Game,
  view: View,
  opts: DrawOpts = NONE,
): void {
  const { map, cam } = game;
  const zoom = cam.zoom;
  const sh = game.shake;
  const shakeX = sh > 0 ? Math.sin(performance.now() * 0.05) * sh : 0;
  const shakeY = sh > 0 ? Math.cos(performance.now() * 0.07) * sh * 0.6 : 0;
  const screen = (gx: number, gy: number) => worldToScreen(gx, gy, cam, view, shakeX, shakeY);

  ctx.fillStyle = '#141513';
  ctx.fillRect(0, 0, view.w, view.h);

  if (!opts.hidden.has('ground')) {
    for (let sum = 0; sum < map.cols + map.rows; sum++) {
      for (let x = 0; x < map.cols; x++) {
        const y = sum - x;
        if (y < 0 || y >= map.rows) continue;
        const tile = terrainCanvas(cellCorners(map, x, y));
        const top = screen(x, y);
        const pad = 1.25;
        const dw = TW * zoom + pad;
        const dh = TH * zoom + pad;
        const dx = Math.round(top.x - HW * zoom - pad / 2);
        const dy = Math.round(top.y - pad / 2);
        if (cull(dx, dy, dw, dh, view)) continue;
        if (tile) ctx.drawImage(tile, dx, dy, dw, dh);
      }
    }
  }

  if (!opts.hidden.has('roads')) {
    for (const m of map.marks) {
      const img = image(decalUrl(m.name));
      const top = screen(m.gx, m.gy);
      if (!img || cull(top.x - HW * zoom, top.y, TW * zoom, TH * zoom, view)) continue;
      drawMark(ctx, img, top, zoom, m.flip);
    }
  }

  // Cell lines sit on the ground. Joined barricades cross those lines; drawing the
  // grid afterwards sliced a white seam through every segment that filled a gap.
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

  const batch: Sorted[] = [];
  const now = performance.now();

  const pushObject = (cat: string, name: string, gx: number, gy: number, layer: LayerId, flip = false) => {
    if (opts.hidden.has(layer)) return;
    const def = cat === 'barricades' ? catalog.walls[name] : catalog.objects[cat as 'buildings']?.[name];
    if (!def) return;
    const [fa, fb] = def.footprint ?? [1, 1];
    const fp = flip ? [fb, fa] : [fa, fb];
    // Centre of the footprint, same order as the reference renderer.
    const depth = gx + gy + (fp[0] + fp[1]) / 2;
    batch.push({
      depth,
      draw: (c) => {
        const img = image(assetUrl(cat, def.file));
        const p = screen(gx + fp[0], gy + fp[1]);
        if (!img) return;
        if (cull(spriteLeft(def, p.x, zoom, flip), p.y - def.anchor[1] * zoom, def.size[0] * zoom, def.size[1] * zoom, view, 480)) return;
        drawSprite(c, img, def.anchor[0], def.anchor[1], p.x, p.y, zoom, def.size[0], def.size[1], flip);
        if (def.fx_points) {
          for (const [fxName, off] of Object.entries(def.fx_points)) {
            const ox = flip ? -off[0] : off[0];
            drawFx(c, fxName, p.x + ox * zoom, p.y + off[1] * zoom, now, zoom);
          }
        }
      },
    });
  };

  if (!opts.hidden.has('decals')) {
    for (const d of map.decals) {
      const def = catalog.decals[d.name];
      if (!def) continue;
      batch.push({
        depth: d.gx + d.gy,
        draw: (c) => {
          const img = image(assetUrl('decals', def.file));
          if (!img) return;
          const p = screen(d.gx, d.gy);
          if (cull(spriteLeft(def, p.x, zoom, d.flip), p.y - def.anchor[1] * zoom, def.size[0] * zoom, def.size[1] * zoom, view)) return;
          drawSprite(c, img, def.anchor[0], def.anchor[1], p.x, p.y, zoom, def.size[0], def.size[1], d.flip);
        },
      });
    }
  }

  for (const o of map.objects) pushObject(o.cat, o.name, o.gx, o.gy, o.cat, o.flip);
  if (!opts.hidden.has('barricades')) {
    for (const w of map.walls) pushObject('barricades', wallSpriteName(map, w), w.gx, w.gy, 'barricades');
  }

  for (const gem of game.gems) {
    batch.push({
      depth: gem.gx + gem.gy + 0.2,
      draw: (c) => drawGem(c, screen(gem.gx, gem.gy), zoom * (TW / 128), now),
    });
  }
  for (const pick of game.pickups) {
    batch.push({
      depth: pick.gx + pick.gy + 0.2,
      draw: (c) => drawPickup(c, screen(pick.gx, pick.gy), zoom * (TW / 128)),
    });
  }
  for (const z of game.zombies) {
    batch.push({
      depth: z.gx + z.gy + 0.35,
      draw: (c) => drawZombie(c, z, screen(z.gx, z.gy), zoom, now),
    });
  }
  batch.push({
    depth: game.player.gx + game.player.gy + 0.4,
    draw: (c) => drawPlayer(c, game, screen(game.player.gx, game.player.gy), zoom, now),
  });

  batch.sort((a, b) => a.depth - b.depth);
  for (const item of batch) item.draw(ctx);

  for (const b of game.bullets) {
    const p = screen(b.gx, b.gy);
    ctx.fillStyle = '#ffe08a';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.5 * zoom * (TW / 128), 0, Math.PI * 2);
    ctx.fill();
  }

  for (const fx of game.fx) drawBurst(ctx, fx, screen(fx.gx, fx.gy), now, zoom);

  if (opts.showCollision) drawCollision(ctx, game, screen, zoom);

  if (opts.debugTerrain) drawTerrainDebug(ctx, map, cam, view, shakeX, shakeY, zoom);

  if (opts.preview && opts.preview.length) {
    ctx.save();
    ctx.fillStyle = 'rgba(120, 190, 255, 0.28)';
    ctx.strokeStyle = 'rgba(150, 214, 255, 0.95)';
    ctx.lineWidth = 1.5;
    for (const cell of opts.preview) {
      if (cell.cx < 0 || cell.cy < 0 || cell.cx >= map.cols || cell.cy >= map.rows) continue;
      diamond(ctx, cell.cx, cell.cy, cam, view, shakeX, shakeY);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  if (opts.hover && opts.hover.cx >= 0 && opts.hover.cy >= 0 && opts.hover.cx < map.cols && opts.hover.cy < map.rows) {
    ctx.save();
    diamond(ctx, opts.hover.cx, opts.hover.cy, cam, view, shakeX, shakeY);
    ctx.fillStyle = 'rgba(255,201,74,0.16)';
    ctx.strokeStyle = 'rgba(255,201,74,0.85)';
    ctx.lineWidth = 1.5;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  if (opts.ghost) drawGhost(ctx, opts.ghost, cam, view, shakeX, shakeY, zoom);
}

/** Solid boxes in red, hazards in orange, the player's radius in blue. */
function drawCollision(
  ctx: CanvasRenderingContext2D,
  game: Game,
  screen: (gx: number, gy: number) => { x: number; y: number },
  zoom: number,
): void {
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
  ctx.setLineDash([]);
  const p = screen(game.player.gx, game.player.gy);
  const r = 0.22 * Math.SQRT2 * zoom;
  ctx.strokeStyle = 'rgba(150,214,255,0.95)';
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, r * HW, r * HH, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

const EDGE_SHIFT: Record<EdgeDir, [number, number]> = {
  n: [0, -1],
  e: [1, 0],
  s: [0, 1],
  w: [-1, 0],
};

function drawTerrainDebug(
  ctx: CanvasRenderingContext2D,
  map: TownMap,
  cam: Camera,
  view: View,
  shakeX: number,
  shakeY: number,
  zoom: number,
): void {
  if (zoom < 0.65) return;
  const index = buildTileIndex(catalog.pairs, catalog.tiles);
  ctx.save();
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let y = 0; y < map.rows; y++) {
    for (let x = 0; x < map.cols; x++) {
      const top = worldToScreen(x, y, cam, view, shakeX, shakeY);
      if (cull(top.x - HW * zoom, top.y, TW * zoom, TH * zoom, view, 0)) continue;
      const corners = cellCorners(map, x, y);
      const entry = terrainEntry(corners, false);
      let fault = false;
      if (entry?.mode === 'composite') {
        for (const dir of Object.keys(EDGE_SHIFT) as EdgeDir[]) {
          const [dx, dy] = EDGE_SHIFT[dir];
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= map.cols || ny >= map.rows) continue;
          const neighbor = cellCorners(map, nx, ny);
          if (terrainEntry(neighbor, false)?.mode !== 'composite') continue;
          if (!sharedEdgeAgrees(corners, dir, neighbor, index.order)) fault = true;
        }
      }
      const mode = !entry ? 'pending' : entry.fallback ? `${entry.mode} fallback` : entry.mode;
      const center = worldToScreen(x + 0.5, y + 0.5, cam, view, shakeX, shakeY);
      ctx.fillStyle = fault ? 'rgba(120, 24, 24, 0.78)' : 'rgba(0, 0, 0, 0.5)';
      ctx.fillRect(center.x - 46, center.y - 20, 92, 40);
      ctx.fillStyle = fault ? '#ffb4b4' : '#f4f1e4';
      ctx.fillText(`${x},${y}`, center.x, center.y - 10);
      ctx.fillText(corners.join(' '), center.x, center.y + 2);
      ctx.fillText(fault ? `${mode} edge` : mode, center.x, center.y + 14);
    }
  }
  ctx.restore();
}

function drawGhost(
  ctx: CanvasRenderingContext2D,
  ghost: Ghost,
  cam: Camera,
  view: View,
  shakeX: number,
  shakeY: number,
  zoom: number,
): void {
  ctx.save();
  ctx.globalAlpha = 0.55;
  const screen = (gx: number, gy: number) => worldToScreen(gx, gy, cam, view, shakeX, shakeY);
  if (ghost.kind === 'object' && ghost.cat) {
    const def = catalog.objects[ghost.cat][ghost.name];
    const img = def ? image(assetUrl(ghost.cat, def.file)) : null;
    if (def && img) {
      const [fa, fb] = def.footprint ?? [1, 1];
      const fp = ghost.flip ? [fb, fa] : [fa, fb];
      const p = screen(ghost.gx + fp[0], ghost.gy + fp[1]);
      drawSprite(ctx, img, def.anchor[0], def.anchor[1], p.x, p.y, zoom, def.size[0], def.size[1], ghost.flip);
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = ghost.ok ? 'rgba(120,220,140,0.9)' : 'rgba(230,80,70,0.95)';
      for (let x = 0; x < fp[0]; x++) {
        for (let y = 0; y < fp[1]; y++) {
          diamond(ctx, ghost.gx + x, ghost.gy + y, cam, view, shakeX, shakeY);
          ctx.stroke();
        }
      }
    }
  } else if (ghost.kind === 'wall') {
    const name = ghost.name;
    const def = catalog.walls[name];
    const img = def ? image(assetUrl('barricades', def.file)) : null;
    if (def && img) {
      const p = screen(ghost.gx + 1, ghost.gy + 1);
      drawSprite(ctx, img, def.anchor[0], def.anchor[1], p.x, p.y, zoom, def.size[0], def.size[1]);
    }
  } else if (ghost.kind === 'mark') {
    const img = image(decalUrl(ghost.name));
    const top = screen(ghost.gx, ghost.gy);
    if (img) drawMark(ctx, img, top, zoom, ghost.flip);
  } else if (ghost.kind === 'decal') {
    const def = catalog.decals[ghost.name];
    const img = def ? image(assetUrl('decals', def.file)) : null;
    if (def && img) {
      const p = screen(ghost.gx, ghost.gy);
      drawSprite(ctx, img, def.anchor[0], def.anchor[1], p.x, p.y, zoom, def.size[0], def.size[1], ghost.flip);
    }
  }
  ctx.restore();
}

function drawFx(ctx: CanvasRenderingContext2D, name: string, x: number, y: number, now: number, zoom: number): void {
  const def = catalog.fx[name];
  if (!def) return;
  const img = image(fxUrl(def));
  if (!img) return;
  const [fw, fh] = def.frame_size;
  const frame = Math.floor(now / 1000 * def.fps) % def.frames;
  ctx.drawImage(img, frame * fw, 0, fw, fh, x - def.anchor[0] * zoom, y - def.anchor[1] * zoom, fw * zoom, fh * zoom);
}

function drawBurst(ctx: CanvasRenderingContext2D, fx: FxBurst, p: { x: number; y: number }, now: number, zoom: number): void {
  const def = catalog.fx[fx.name];
  if (!def) return;
  const img = image(fxUrl(def));
  if (!img) return;
  const i = Math.floor(((now - fx.t0) / 1000) * def.fps);
  if (i < 0 || i >= def.frames) return;
  const [fw, fh] = def.frame_size;
  let dx = p.x;
  let dy = p.y;
  ctx.save();
  if (fx.angle) {
    ctx.translate(p.x, p.y);
    ctx.rotate(fx.angle);
    dx = 0;
    dy = 0;
  }
  ctx.drawImage(
    img,
    i * fw,
    0,
    fw,
    fh,
    dx - def.anchor[0] * zoom,
    dy - def.anchor[1] * zoom,
    fw * zoom,
    fh * zoom,
  );
  ctx.restore();
}

function drawGem(ctx: CanvasRenderingContext2D, p: { x: number; y: number }, zoom: number, now: number): void {
  const bob = Math.sin(now / 180) * 3 * zoom;
  ctx.save();
  ctx.translate(p.x, p.y + bob);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath();
  ctx.ellipse(0, 6 * zoom, 6 * zoom, 3 * zoom, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#8dff72';
  ctx.beginPath();
  ctx.moveTo(0, -9 * zoom);
  ctx.lineTo(6 * zoom, 0);
  ctx.lineTo(0, 8 * zoom);
  ctx.lineTo(-6 * zoom, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawPickup(ctx: CanvasRenderingContext2D, p: { x: number; y: number }, zoom: number): void {
  const img = image('/assets/icons/@64/medkit.png');
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath();
  ctx.ellipse(p.x, p.y + 4, 10 * zoom, 5 * zoom, 0, 0, Math.PI * 2);
  ctx.fill();
  if (img) ctx.drawImage(img, p.x - 16 * zoom, p.y - 28 * zoom, 32 * zoom, 32 * zoom);
  ctx.restore();
}

function drawZombie(
  ctx: CanvasRenderingContext2D,
  z: Zombie,
  p: { x: number; y: number },
  zoom: number,
  now: number,
): void {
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
  ctx.fillStyle = '#2a1c1c';
  ctx.fillRect(-3 * s, -30 * s, 2 * s, 2 * s);
  ctx.fillRect(1.5 * s, -30 * s, 2 * s, 2 * s);
  const swing = Math.sin(now / 100 + z.phase) * 5 * s;
  ctx.strokeStyle = flash ? '#f4f1e4' : z.color;
  ctx.lineWidth = 3 * s;
  ctx.beginPath();
  ctx.moveTo(-8 * s, -16 * s);
  ctx.lineTo(-14 * s, -6 * s + swing);
  ctx.moveTo(8 * s, -16 * s);
  ctx.lineTo(14 * s, -6 * s - swing);
  ctx.stroke();
  ctx.restore();
}

function drawPlayer(
  ctx: CanvasRenderingContext2D,
  game: Game,
  p: { x: number; y: number },
  zoom: number,
  now: number,
): void {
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

export type { Bullet, Gem, Pickup };
