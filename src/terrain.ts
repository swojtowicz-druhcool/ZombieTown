// Ground transitions. Every ground tile belongs to a terrain (dirt, grass, pavers...). Where a
// terrain that spreads meets one of lower rank, its texture runs onto the neighbouring cell's
// diamond with a ragged, feathered edge. This happens when the ground is drawn, so maps only
// store plain tiles and the editor never shows transition pieces.
import { catalog } from './catalog';
import { cellKey, groundAt } from './mapdata';
import type { TownMap } from './types';

/** How a terrain's edge runs onto a lower one. Lengths are in cells. */
export interface EdgeStyle {
  /** How far into the neighbour the edge reaches on average. */
  reach: number;
  /** How ragged the edge is: the noise added to the distance. */
  amp: number;
  /** Width of the soft fade at the edge. */
  feather: number;
  /** Picks a different noise for this terrain, so edges of different terrains don't line up. */
  seed: number;
}

export interface Terrain {
  name: string;
  /** Higher ranks run onto lower ones. Equal ranks meet with a plain tile edge. */
  rank: number;
  /** How this terrain spreads onto lower ranks; null when it keeps a hard tile edge. */
  spread: EdgeStyle | null;
  /** False for ground nothing may run onto: water (its shore tiles do that job), cliffs, planks. */
  takes: boolean;
}

interface Rule {
  match: RegExp;
  terrain: Terrain;
}

const SOIL: EdgeStyle = { reach: 0.5, amp: 0.3, feather: 0.08, seed: 1 };
const GRASS: EdgeStyle = { reach: 0.55, amp: 0.34, feather: 0.07, seed: 2 };
const DUST: EdgeStyle = { reach: 0.5, amp: 0.3, feather: 0.1, seed: 6 };
const RUBBLE: EdgeStyle = { reach: 0.34, amp: 0.14, feather: 0.05, seed: 3 };
const CONCRETE: EdgeStyle = { reach: 0.3, amp: 0.11, feather: 0.04, seed: 4 };
/** Floor tiles break off in chips: a short reach and almost no fade. */
const TILES: EdgeStyle = { reach: 0.26, amp: 0.13, feather: 0.012, seed: 5 };

const t = (name: string, rank: number, spread: EdgeStyle | null, takes = true): Terrain => ({ name, rank, spread, takes });

const WATER = t('water', -1, null, false);
/** The dark rural soil: the A1 bank and the E8 field tile are the same ground. */
const MUD = t('mud', 3, SOIL);

/** Terrains per tileset, matched on ground base names. A ground tile no rule matches never blends. */
const TERRAINS: Record<string, Rule[]> = {
  zombiecity1: [
    { match: /^Ground A\d+$/, terrain: t('pavers', 1, null) },
    { match: /^Ground B\d+$/, terrain: t('asphalt', 0, null) },
    { match: /^Ground C\d+$/, terrain: t('floor tiles', 2, TILES) },
    { match: /^Ground E\d+$/, terrain: t('concrete', 3, CONCRETE) },
    { match: /^Ground D\d+$/, terrain: t('dirt', 4, SOIL) },
    { match: /^Ground W\d+$/, terrain: WATER },
  ],
  // Only full tiles get here: mixed ones (MIXED_GROUND in catalog.ts) load as their full tile.
  zombierural1: [
    { match: /^Ground (A1|E8)$/, terrain: MUD },
    { match: /^Ground A(1[5-9]|[2-9]\d)$/, terrain: t('cliff', -1, null, false) },
    { match: /^Ground A\d+$/, terrain: WATER },
    { match: /^Ground B\d+$/, terrain: t('asphalt', 0, null) },
    { match: /^Ground C\d+$/, terrain: t('rubble', 2, RUBBLE) },
    { match: /^Ground D\d+$/, terrain: t('planks', -1, null, false) },
    { match: /^Ground E1$/, terrain: t('dry dirt', 4, DUST) },
    { match: /^Ground E\d+$/, terrain: MUD },
    { match: /^Ground G\d+$/, terrain: t('grass', 5, GRASS) },
  ],
};

/** The terrain of a ground base name ("Ground E3") in a tileset, or null when it has none. */
export function terrainOfBase(tileset: string, base: string): Terrain | null {
  return TERRAINS[tileset]?.find((r) => r.match.test(base))?.terrain ?? null;
}

const byId = new Map<string, Terrain | null>();
let byIdTileset = '';

/** The terrain of a ground piece id ("Ground E3_W") in the active tileset. */
export function terrainOf(id: string): Terrain | null {
  if (byIdTileset !== catalog.tileset) {
    byId.clear();
    byIdTileset = catalog.tileset;
  }
  let found = byId.get(id);
  if (found === undefined) {
    const def = catalog.pieces[id];
    // Water tiles get their edges from shore tiles, whatever the table says.
    found = def?.water?.length ? WATER : terrainOfBase(catalog.tileset, def?.base ?? id.replace(/_[NESW]$/, ''));
    byId.set(id, found);
  }
  return found;
}

/** The eight neighbours, edges first. */
export const NEIGHBOURS: readonly (readonly [number, number])[] = [
  [1, 0], [0, 1], [-1, 0], [0, -1],
  [1, 1], [-1, 1], [-1, -1], [1, -1],
];

/** Noise repeats every PERIOD cells, so a cell's blend depends only on its position modulo this. */
export const PERIOD = 4;

/** Integer frequencies over one period, so the noise tiles across PERIOD cells. */
const WAVES: readonly (readonly [number, number, number])[] = [
  [1, 0, 1], [0, 1, 1], [1, 1, 0.8], [1, -1, 0.8],
  [3, 1, 0.55], [1, 3, 0.55], [2, -3, 0.45], [-3, 2, 0.45],
  [5, 2, 0.3], [-2, 5, 0.3], [7, -4, 0.2], [4, 7, 0.2],
  [11, 3, 0.12], [-3, 11, 0.12],
];
const WAVE_SUM = WAVES.reduce((s, w) => s + w[2], 0);

/** Smooth noise in -1..1 over world grid coordinates; tiles every PERIOD cells. */
export function edgeNoise(wx: number, wy: number, seed: number): number {
  let n = 0;
  WAVES.forEach(([i, j, a], k) => {
    const phase = Math.sin((k + 1) * 12.9898 + seed * 78.233) * 43758.5453;
    n += a * Math.sin(((i * wx + j * wy) / PERIOD) * Math.PI * 2 + phase);
  });
  return n / WAVE_SUM;
}

function smoothstep(a: number, b: number, x: number): number {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
}

/**
 * How much of a neighbour's terrain shows at (u, v) inside a cell, 0..1. (dx, dy) is the
 * neighbour's offset and (wx, wy) the point in world grid coordinates, for the noise. It
 * depends only on the distance to the neighbour's square, so two cells that both take the
 * same neighbour agree along their shared edge, and it is 1 where the cell touches it.
 */
export function spreadAlpha(style: EdgeStyle, dx: number, dy: number, u: number, v: number, wx: number, wy: number): number {
  const ddx = dx < 0 ? u : dx > 0 ? 1 - u : 0;
  const ddy = dy < 0 ? v : dy > 0 ? 1 - v : 0;
  const d = Math.hypot(ddx, ddy) + edgeNoise(wx, wy, style.seed) * style.amp;
  return 1 - smoothstep(style.reach - style.feather, style.reach + style.feather, d);
}

/** One neighbour tile running onto a cell. */
export interface Spread {
  /** The neighbour's ground piece id: its own image is what shows. */
  id: string;
  dx: number;
  dy: number;
  style: EdgeStyle;
}

/** Cell edges that walls stand on, as "x,y:n" keys, so terrain doesn't run through a wall. */
export function wallEdgeSet(map: TownMap): Set<string> {
  const out = new Set<string>();
  for (const o of map.objects) {
    if (o.cat !== 'walls') continue;
    const edges = catalog.pieces[`${o.name}_${o.dir}`]?.edges;
    if (!edges) continue;
    for (const e of edges) out.add(`${cellKey(o.gx, o.gy)}:${e}`);
  }
  return out;
}

/** True when a wall stands between a cell and its edge neighbour (dx, dy). */
function walled(walls: Set<string>, x: number, y: number, dx: number, dy: number): boolean {
  if (dx === 1) return walls.has(`${cellKey(x, y)}:e`) || walls.has(`${cellKey(x + 1, y)}:w`);
  if (dx === -1) return walls.has(`${cellKey(x, y)}:w`) || walls.has(`${cellKey(x - 1, y)}:e`);
  if (dy === 1) return walls.has(`${cellKey(x, y)}:s`) || walls.has(`${cellKey(x, y + 1)}:n`);
  return walls.has(`${cellKey(x, y)}:n`) || walls.has(`${cellKey(x, y - 1)}:s`);
}

/**
 * The neighbours whose terrain runs onto cell (x, y), lowest rank first, in the order to draw
 * them over the cell's own tile.
 */
export function spreadsAt(map: TownMap, x: number, y: number, walls?: Set<string>): Spread[] {
  const here = terrainOf(groundAt(map, x, y));
  if (!here?.takes) return [];
  const out: (Spread & { rank: number })[] = [];
  for (const [dx, dy] of NEIGHBOURS) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= map.cols || ny >= map.rows) continue;
    const id = groundAt(map, nx, ny);
    const there = terrainOf(id);
    if (!there?.spread || there.rank <= here.rank) continue;
    if (walls?.size) {
      // A corner neighbour is cut off by a wall on either edge between the two cells.
      if (dx && dy ? walled(walls, x, y, dx, 0) || walled(walls, x, y, 0, dy) || walled(walls, nx, ny, -dx, 0) || walled(walls, nx, ny, 0, -dy) : walled(walls, x, y, dx, dy)) continue;
    }
    out.push({ id, dx, dy, style: there.spread, rank: there.rank });
  }
  out.sort((a, b) => a.rank - b.rank);
  return out.map(({ rank: _rank, ...s }) => s);
}
