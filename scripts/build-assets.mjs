// Builds the asset manifests the game loads, straight from the PNGs:
//   assets/tilesets/<set>/tileset.json      pieces, anchors, footprints, default collision
//   assets/characters/<pack>/zombies.json   zombie looks, animation sheets, foot anchors, fx strips
//   assets/characters/player/player.json    the player's animation sheets and foot anchor
// Run after adding or changing art:  npm run assets
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const TILESETS = ['zombiecity1', 'zombierural1'];
const PACKS = ['zombiepack1'];
const PLAYERS = ['player'];

/** Ground diamond of one cell: 128 x 64. Pieces share a 128 x 256 canvas per cell. */
const TILE_W = 128;
const TILE_H = 64;
/** Where the north corner of a 1x1 piece's top surface sits in its 128 x 256 canvas. */
const CELL_ANCHOR = [64, 176];
/** Opaque enough to be the piece itself, not its soft drop shadow. */
const SOLID = 200;
/** How deep a wall reaches back from the face we can see, in cells. */
const WALL_T = 0.2;

// ---------- PNG ----------

function readPng(file) {
  const buf = fs.readFileSync(file);
  let pos = 8;
  let width = 0;
  let height = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 6 || data[12] !== 0) throw new Error(`${file}: only 8-bit RGBA, non-interlaced PNGs are supported`);
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? out[dst + x - 4] : 0;
      const b = y > 0 ? out[dst - stride + x] : 0;
      const c = x >= 4 && y > 0 ? out[dst - stride + x - 4] : 0;
      let v = raw[src + x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[dst + x] = v & 255;
    }
  }
  const at = (x, y) => (y * width + x) * 4;
  return {
    width,
    height,
    alpha: (x, y) => out[at(x, y) + 3],
    rgb: (x, y) => [out[at(x, y)], out[at(x, y) + 1], out[at(x, y) + 2]],
    /** Bright enough to be the piece, not its near-black drop shadow. */
    lit: (x, y) => Math.max(out[at(x, y)], out[at(x, y) + 1], out[at(x, y) + 2]) >= 28,
  };
}

// ---------- Tileset ----------

/** Family name (file name without number and facing) to editor category. */
const FAMILY_CAT = {
  Ground: 'ground',
  Splat: 'decals',
  Wall: 'walls',
  WallHalf: 'walls',
  WallSurface: 'walls',
  Fence: 'walls',
  Pillar: 'walls',
  Roof: 'walls',
  Stairs: 'walls',
  Ramp: 'walls',
  WallDetail: 'details',
  Flora: 'flora',
  Tree: 'flora',
  Object: 'props',
  StreetLamp: 'props',
  Car: 'vehicles',
};

/** How the default collision is worked out, per family. */
const FAMILY_SHAPE = {
  Ground: 'none',
  Splat: 'none',
  WallDetail: 'none',
  Flora: 'none',
  Wall: 'wall',
  WallHalf: 'wall',
  WallSurface: 'wall',
  Fence: 'wall',
  Roof: 'full',
  Stairs: 'full',
  Ramp: 'full',
  Pillar: 'solid',
  Object: 'solid',
  StreetLamp: 'solid',
  Car: 'solid',
  Tree: 'trunk',
};

/**
 * Per-tileset changes to the tables above, keyed by family ("Roof") or family and letter ("Ground F").
 * Rural roofs are raised beams and panels, not solid blocks; its rails sit on top of the ground.
 */
const TILESET_RULES = {
  zombierural1: {
    cat: {
      Roof: 'details',
      'Ground F': 'decals',
      Cliff: 'walls',
      Boat: 'vehicles',
      Bridge: 'props',
      Silo: 'props',
      WaterTower: 'props',
      Windmill: 'props',
    },
    shape: {
      Roof: 'none',
      'Ground F': 'none',
      Cliff: 'full',
      Boat: 'solid',
      Bridge: 'none',
      Silo: 'solid',
      WaterTower: 'solid',
      Windmill: 'solid',
    },
  },
};

/** PNG paths under a folder, subfolders included, relative to it with forward slashes. */
function listPngs(dir, sub = '') {
  const out = [];
  for (const entry of fs.readdirSync(path.join(dir, sub), { withFileTypes: true })) {
    const rel = sub ? `${sub}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listPngs(dir, rel));
    else if (entry.name.endsWith('.png')) out.push(rel);
  }
  return out;
}

const round = (v) => Math.round(v * 1000) / 1000;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** The lowest solid pixel of each column: where the piece meets the ground, seen from the front. */
function bottoms(png, solid = SOLID, noShadow = false) {
  const cols = [];
  for (let x = 0; x < png.width; x++) {
    let count = 0;
    let low = -1;
    for (let y = 0; y < png.height; y++) {
      if (png.alpha(x, y) >= solid && (!noShadow || png.lit(x, y))) {
        count++;
        low = y;
      }
    }
    cols.push(count >= 3 ? low : -1);
  }
  return cols;
}

/** Canvas pixel on the ground plane to grid cells from the piece's origin (the footprint's north corner). */
function toGrid(px, py, anchor) {
  const a = (px - anchor[0]) / (TILE_W / 2);
  const b = (py - anchor[1]) / (TILE_H / 2);
  return { gx: (a + b) / 2, gy: (b - a) / 2 };
}

function fitBox(b, fp, min = 0.12) {
  let x0 = clamp(Math.min(b.x0, b.x1), 0, fp[0]);
  let x1 = clamp(Math.max(b.x0, b.x1), 0, fp[0]);
  let y0 = clamp(Math.min(b.y0, b.y1), 0, fp[1]);
  let y1 = clamp(Math.max(b.y0, b.y1), 0, fp[1]);
  if (x1 - x0 < min) {
    const c = clamp((x0 + x1) / 2, min / 2, fp[0] - min / 2);
    x0 = c - min / 2;
    x1 = c + min / 2;
  }
  if (y1 - y0 < min) {
    const c = clamp((y0 + y1) / 2, min / 2, fp[1] - min / 2);
    y0 = c - min / 2;
    y1 = c + min / 2;
  }
  return { x0: round(x0), y0: round(y0), x1: round(x1), y1: round(y1) };
}

/**
 * A solid piece: its base outline's leftmost point is the west corner of its box and
 * its rightmost point the east corner, which fixes all four sides.
 */
function solidBox(png, anchor, fp, shrink = 0, noShadow = true) {
  const low = bottoms(png, SOLID, noShadow);
  const xs = low.map((y, x) => (y >= 0 ? x : -1)).filter((x) => x >= 0);
  if (xs.length < 4) return null;
  const l = xs[Math.min(2, xs.length - 1)];
  const r = xs[Math.max(0, xs.length - 3)];
  const west = toGrid(l + 0.5, low[l] + 0.5, anchor);
  const east = toGrid(r + 0.5, low[r] + 0.5, anchor);
  let box = { x0: west.gx, y1: west.gy, x1: east.gx, y0: east.gy };
  const inside = (v, size) => v > -0.5 && v < size + 0.5;
  if (box.x1 - box.x0 < 0.08 || box.y1 - box.y0 < 0.08 || ![box.x0, box.x1].every((v) => inside(v, fp[0])) || ![box.y0, box.y1].every((v) => inside(v, fp[1]))) {
    // Flat or odd outlines: a square as wide as the base, centred in the footprint.
    const side = clamp((r - l) / TILE_W, 0.2, 0.9 * fp[0]);
    const d = ((l + r) / 2 - anchor[0]) / (TILE_W / 2);
    const cx = (fp[0] + d) / 2;
    const cy = (fp[1] - d) / 2;
    box = { x0: cx - side / 2, x1: cx + side / 2, y0: cy - side / 2, y1: cy + side / 2 };
  }
  if (shrink > 0) {
    const cx = (box.x0 + box.x1) / 2;
    const cy = (box.y0 + box.y1) / 2;
    const hx = Math.abs(box.x1 - box.x0) * (1 - shrink) / 2;
    const hy = Math.abs(box.y1 - box.y0) * (1 - shrink) / 2;
    box = { x0: cx - hx, x1: cx + hx, y0: cy - hy, y1: cy + hy };
  }
  return fitBox(box, fp, 0.15);
}

/**
 * Wall pieces stand on cell edges. Their base outline is made of straight runs: one
 * sloping down to the right runs along the grid x axis, one sloping up runs along y.
 * Each run becomes a thin box reaching back from the face we can see.
 */
function wallBoxes(png, anchor, fp, solid = SOLID) {
  const low = bottoms(png, solid);
  const label = low.map((y, x) => {
    const a = low[x - 3];
    const b = low[x + 3];
    if (y < 0 || a === undefined || b === undefined || a < 0 || b < 0) return 0;
    const s = (b - a) / 6;
    return s > 0.2 ? 1 : s < -0.2 ? -1 : 0;
  });
  // Flat spots (a corner's tip, the end of a run) join the run before them.
  for (let x = 1; x < label.length; x++) if (label[x] === 0 && low[x] >= 0) label[x] = label[x - 1];
  for (let x = label.length - 2; x >= 0; x--) if (label[x] === 0 && low[x] >= 0) label[x] = label[x + 1];
  const runs = [];
  for (let x = 0; x < label.length; x++) {
    if (low[x] < 0 || label[x] === 0) continue;
    const last = runs[runs.length - 1];
    if (last && last.dir === label[x] && last.end === x - 1) last.end = x;
    else runs.push({ dir: label[x], start: x, end: x });
  }
  const boxes = [];
  for (const run of runs) {
    if (run.end - run.start < 8) continue;
    const a = toGrid(run.start + 0.5, low[run.start] + 0.5, anchor);
    const b = toGrid(run.end + 0.5, low[run.end] + 0.5, anchor);
    if (run.dir > 0) {
      // Along x, at one y: the face we see is its front, so the wall reaches back to smaller y.
      const y = Math.max((a.gy + b.gy) / 2, WALL_T);
      boxes.push(fitBox({ x0: a.gx, x1: b.gx, y0: y - WALL_T, y1: y }, fp));
    } else {
      const x = Math.max((a.gx + b.gx) / 2, WALL_T);
      boxes.push(fitBox({ x0: x - WALL_T, x1: x, y0: a.gy, y1: b.gy }, fp));
    }
  }
  // The short face at a wall's end shows as its own little run; keep only real lengths.
  const length = (b) => Math.max(b.x1 - b.x0, b.y1 - b.y0);
  const longest = Math.max(0, ...boxes.map(length));
  return boxes.filter((b) => length(b) >= Math.min(0.4, longest * 0.6));
}

/** Which cell edges a 1x1 piece's boxes sit along: n is y = 0, e is x = 1, s is y = 1, w is x = 0. */
function edgesOf(boxes) {
  const out = new Set();
  for (const b of boxes) {
    const w = b.x1 - b.x0;
    const h = b.y1 - b.y0;
    if (w >= 0.5 && h <= 0.45) {
      if (b.y0 <= 0.3) out.add('n');
      else if (b.y1 >= 0.7) out.add('s');
    }
    if (h >= 0.5 && w <= 0.45) {
      if (b.x0 <= 0.3) out.add('w');
      else if (b.x1 >= 0.7) out.add('e');
    }
  }
  return ['n', 'e', 's', 'w'].filter((e) => out.has(e)).join('');
}

/** Edges in clockwise order, and facings in the order a piece turns through them. */
const CW_EDGES = ['e', 's', 'w', 'n'];
const FACINGS_CW = ['N', 'E', 'S', 'W'];

/** A box in a 1x1 cell turned one step clockwise: the e edge goes to s, s to w, and so on. */
function turnBox(b, steps) {
  let out = b;
  for (let i = 0; i < steps; i++) out = { x0: round(1 - out.y1), y0: out.x0, x1: round(1 - out.y0), y1: out.x1 };
  return out;
}

/** The clockwise-first edge of an adjacent pair ("es" -> e, "nw" -> w), or null if it isn't one. */
function cornerStart(edges) {
  if (edges.length !== 2) return null;
  for (let i = 0; i < 4; i++) {
    const a = CW_EDGES[i];
    const b = CW_EDGES[(i + 1) % 4];
    if (edges.includes(a) && edges.includes(b)) return i;
  }
  return null;
}

/**
 * The four facings of a wall are one drawing turned, so they must stand on edges that turn with them.
 * Door frames and broken boards confuse the outline of some facings: vote across all four for a
 * straight wall or a corner and the turn that fits most, then give every facing that edge, copying
 * collision from a facing that agreed.
 */
function settleWallFacings(pieces, base) {
  const facings = FACINGS_CW.map((d) => pieces[`${base}_${d}`]);
  if (facings.some((p) => !p || p.footprint[0] !== 1)) return;
  const straight = [0, 0, 0, 0];
  const corner = [0, 0, 0, 0];
  facings.forEach((p, di) => {
    if (p.edges.length === 1) straight[(CW_EDGES.indexOf(p.edges) - di + 4) % 4]++;
    const start = cornerStart(p.edges);
    if (start !== null) corner[(start - di + 4) % 4]++;
  });
  const bestS = Math.max(...straight);
  const bestC = Math.max(...corner);
  let kind = null;
  if (bestC >= 2 && bestC > bestS) kind = 'corner';
  else if (bestS >= 2) kind = 'straight';
  if (!kind) return;
  const votes = kind === 'corner' ? corner : straight;
  const offset = votes.indexOf(kind === 'corner' ? bestC : bestS);
  const want = (di) => {
    const i = (di + offset) % 4;
    const set = kind === 'corner' ? [CW_EDGES[i], CW_EDGES[(i + 1) % 4]] : [CW_EDGES[i]];
    return ['n', 'e', 's', 'w'].filter((e) => set.includes(e)).join('');
  };
  const good = facings.findIndex((p, di) => p.edges === want(di));
  if (good < 0) return;
  facings.forEach((p, di) => {
    const edges = want(di);
    if (p.edges === edges) return;
    p.edges = edges;
    p.boxes = facings[good].boxes.map((b) => turnBox(b, (di - good + 4) % 4));
  });
}

/** Water is dark teal: clearly more blue and green than red. Asphalt, dirt and grass aren't. */
function isWater([r, g, b]) {
  return b >= r + 12 && g >= r + 10;
}

/** Sub-cells per side when a ground tile's water is mapped out. */
const WATER_RES = 4;

/**
 * Where a ground tile shows water, as boxes in cells: its top face is sampled on a
 * WATER_RES x WATER_RES grid and the wet sub-cells are merged into rectangles.
 */
function waterBoxes(png, anchor, fp) {
  const n = WATER_RES * fp[0];
  const wet = [];
  let any = false;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let hits = 0;
      let total = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const gx = (x + (sx + 0.5) / 4) / WATER_RES;
          const gy = (y + (sy + 0.5) / 4) / WATER_RES;
          const px = Math.floor(anchor[0] + (gx - gy) * (TILE_W / 2));
          const py = Math.floor(anchor[1] + (gx + gy) * (TILE_H / 2));
          if (px < 0 || py < 0 || px >= png.width || py >= png.height || png.alpha(px, py) < SOLID) continue;
          total++;
          if (isWater(png.rgb(px, py))) hits++;
        }
      }
      const w = total > 0 && hits / total >= 0.5;
      wet.push(w);
      any ||= w;
    }
  }
  if (!any) return [];
  // Greedy: grow each run along x, then down while the whole run stays wet.
  const used = new Array(n * n).fill(false);
  const boxes = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!wet[y * n + x] || used[y * n + x]) continue;
      let x1 = x;
      while (x1 + 1 < n && wet[y * n + x1 + 1] && !used[y * n + x1 + 1]) x1++;
      let y1 = y;
      const rowOk = (yy) => {
        for (let xx = x; xx <= x1; xx++) if (!wet[yy * n + xx] || used[yy * n + xx]) return false;
        return true;
      };
      while (y1 + 1 < n && rowOk(y1 + 1)) y1++;
      for (let yy = y; yy <= y1; yy++) for (let xx = x; xx <= x1; xx++) used[yy * n + xx] = true;
      boxes.push({ x0: round(x / WATER_RES), y0: round(y / WATER_RES), x1: round((x1 + 1) / WATER_RES), y1: round((y1 + 1) / WATER_RES) });
    }
  }
  return boxes;
}

const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });

function buildTileset(name) {
  const dir = path.join('assets', 'tilesets', name);
  const rules = TILESET_RULES[name] ?? { cat: {}, shape: {} };
  // Files without a facing, like Silo_Shadow.png, aren't pieces.
  const files = listPngs(dir).filter((f) => /_[NESW]\.png$/.test(f)).sort(natural);
  const pieces = {};
  const bases = {};
  const unknown = new Set();
  for (const file of files) {
    const id = path.basename(file).replace(/\.png$/, '');
    const base = id.replace(/_[NESW]$/, '');
    const facing = id.slice(-1);
    const family = base.replace(/\s*[A-Z]?\d+$/, '');
    const group = base.replace(/\d+$/, '').trim();
    const cat = rules.cat[group] ?? rules.cat[family] ?? FAMILY_CAT[family];
    if (!cat) {
      unknown.add(family);
      continue;
    }
    const png = readPng(path.join(dir, file));
    const k = png.width / TILE_W;
    const fp = [k, k];
    // The canvas grows with the footprint; its ground diamond keeps the same place at the bottom.
    const anchor = [png.width / 2, png.height - (256 - CELL_ANCHOR[1]) * k];
    const shape = rules.shape[group] ?? rules.shape[family] ?? FAMILY_SHAPE[family] ?? 'full';
    let boxes;
    if (shape === 'none') boxes = [];
    else if (shape === 'full') boxes = [{ x0: 0, y0: 0, x1: fp[0], y1: fp[1] }];
    // Fences are mesh: mostly see-through, so a lower bar for what counts as the piece.
    else if (shape === 'wall') boxes = wallBoxes(png, anchor, fp, family === 'Fence' ? 40 : SOLID);
    else if (shape === 'trunk') boxes = [{ x0: 0.35 * fp[0], y0: 0.35 * fp[1], x1: 0.65 * fp[0], y1: 0.65 * fp[1] }];
    // Cars are nearly as dark as their shadows, so they keep the plain outline.
    else boxes = [solidBox(png, anchor, fp, 0, family !== 'Car')].filter(Boolean);
    if (shape === 'wall' && boxes.length === 0) boxes = [solidBox(png, anchor, fp)].filter(Boolean);
    const piece = { cat, base, dir: facing, file, size: [png.width, png.height], anchor, footprint: fp, boxes };
    if (cat === 'walls' && fp[0] === 1) piece.edges = edgesOf(boxes);
    if (cat === 'ground') {
      const water = waterBoxes(png, anchor, fp);
      if (water.length) piece.water = water;
    }
    pieces[id] = piece;
    (bases[cat] ??= []).includes(base) || bases[cat].push(base);
  }
  if (unknown.size) console.warn(`${name}: no category for ${[...unknown].join(', ')}; add them to FAMILY_CAT`);
  for (const base of bases.walls ?? []) settleWallFacings(pieces, base);
  for (const list of Object.values(bases)) list.sort(natural);
  const out = { name, tile: [TILE_W, TILE_H], cellAnchor: CELL_ANCHOR, bases, pieces };
  fs.writeFileSync(path.join(dir, 'tileset.json'), JSON.stringify(out, null, 1));
  console.log(`${dir}/tileset.json: ${Object.keys(pieces).length} pieces`);
}

// ---------- Zombies ----------

const FRAMES = 15;
const FACINGS = 8;

const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

/** Feet and height of the figure in a sheet, from the solid pixels of every frame. */
function figure(png, cell) {
  const feetX = [];
  const feetY = [];
  const heights = [];
  for (let row = 0; row < FACINGS; row++) {
    for (let f = 0; f < FRAMES; f++) {
      let x0 = cell;
      let x1 = -1;
      let y0 = cell;
      let y1 = -1;
      for (let y = 0; y < cell; y++) {
        for (let x = 0; x < cell; x++) {
          if (png.alpha(f * cell + x, row * cell + y) < SOLID) continue;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
      if (x1 < 0) continue;
      feetX.push((x0 + x1) / 2);
      feetY.push(y1);
      heights.push(y1 - y0);
    }
  }
  return { foot: [Math.round(median(feetX)), Math.round(median(feetY))], height: Math.round(median(heights)) };
}

/**
 * Where the gun's muzzle is, per facing, as [x, y] sheet pixels from the feet: the centre of the
 * muzzle-flash pixels (bright yellow) the shooting sheets draw, over all their frames.
 */
function muzzles(sheets, cell, foot) {
  const out = [];
  for (let row = 0; row < FACINGS; row++) {
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (const png of sheets) {
      for (let f = 0; f < FRAMES; f++) {
        for (let y = 0; y < cell; y++) {
          for (let x = 0; x < cell; x++) {
            const px = f * cell + x;
            const py = row * cell + y;
            if (png.alpha(px, py) < 128) continue;
            const [r, g, b] = png.rgb(px, py);
            if (r > 220 && g > 170 && b < 140) {
              sx += x;
              sy += y;
              n++;
            }
          }
        }
      }
    }
    out.push(n ? [Math.round(sx / n - foot[0]), Math.round(sy / n - foot[1])] : null);
  }
  return out.every(Boolean) ? out : undefined;
}

/** Centre of all solid pixels across a strip's frames. */
function stripCentre(png, cell) {
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let y = 0; y < png.height; y += 2) {
    for (let x = 0; x < png.width; x += 2) {
      if (png.alpha(x, y) < SOLID) continue;
      sx += x % cell;
      sy += y;
      n++;
    }
  }
  return n ? [Math.round(sx / n), Math.round(sy / n)] : [cell / 2, cell / 2];
}

function buildPack(name) {
  const dir = path.join('assets', 'characters', name);
  const looks = {};
  const fx = {};
  for (const sub of fs.readdirSync(dir).sort(natural)) {
    const full = path.join(dir, sub);
    if (!fs.statSync(full).isDirectory()) continue;
    const files = fs.readdirSync(full).filter((f) => f.endsWith('.png')).sort(natural);
    const walk = files.filter((f) => /^Walk\d*\.png$/.test(f));
    if (!walk.length) {
      // A strip of effect frames, like Blood1.png: one row of square frames.
      for (const file of files) {
        const png = readPng(path.join(full, file));
        const cell = png.height;
        fx[file.replace(/\.png$/, '')] = {
          group: sub,
          file: `${sub}/${file}`,
          frames: Math.round(png.width / cell),
          frame_size: [cell, cell],
          anchor: stripCentre(png, cell),
        };
      }
      continue;
    }
    const attack = files.filter((f) => /^Attack\d*\.png$/.test(f));
    const die = files.filter((f) => /^Die\d*\.png$/.test(f));
    const first = readPng(path.join(full, walk[0]));
    const cell = first.width / FRAMES;
    const fig = figure(first, cell);
    looks[sub] = {
      cell,
      frames: FRAMES,
      foot: fig.foot,
      height: fig.height,
      walk: walk.map((f) => `${sub}/${f}`),
      attack: attack.map((f) => `${sub}/${f}`),
      die: die.map((f) => `${sub}/${f}`),
    };
  }
  const out = { name, frames: FRAMES, facings: FACINGS, looks, fx };
  fs.writeFileSync(path.join(dir, 'zombies.json'), JSON.stringify(out, null, 1));
  console.log(`${dir}/zombies.json: ${Object.keys(looks).length} looks, ${Object.keys(fx).length} fx strips`);
}

/** The player: one folder of named sheets (Idle, Run, RunAttack, Die...) in the zombie layout. */
function buildPlayer(name) {
  const dir = path.join('assets', 'characters', name);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort(natural);
  const idle = files.find((f) => /^Idle\d*\.png$/.test(f)) ?? files[0];
  const first = readPng(path.join(dir, idle));
  const cell = first.width / FRAMES;
  const fig = figure(first, cell);
  const sheets = {};
  for (const f of files) sheets[f.replace(/\.png$/, '')] = `${name}/${f}`;
  const shooting = files.filter((f) => /^(Attack1|\w+Attack)\.png$/.test(f)).map((f) => readPng(path.join(dir, f)));
  const muzzle = muzzles(shooting, cell, fig.foot);
  const out = { name, cell, frames: FRAMES, facings: FACINGS, foot: fig.foot, height: fig.height, muzzle, sheets };
  fs.writeFileSync(path.join(dir, 'player.json'), JSON.stringify(out, null, 1));
  console.log(`${dir}/player.json: ${files.length} sheets`);
}

for (const name of TILESETS) buildTileset(name);
for (const name of PACKS) buildPack(name);
for (const name of PLAYERS) buildPlayer(name);
