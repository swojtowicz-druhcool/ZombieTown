// Shorelines: water cells next to land show a shore tile whose water outline fits the land around it.
import { catalog, pieceId } from './catalog';
import { groundAt, isWaterGround, setGround } from './mapdata';
import { DIRS } from './types';
import type { TownMap } from './types';

/** Sub-cells per side of a tile's water mask (the resolution build-assets maps water at). */
const N = 4;
/** A sub-cell this close (in cells) to a land neighbour should be land: about a quarter of the cell. */
const REACH = 0.3;
/** Interior cells keep their tile if it is at least this much water, so hand-picked rocky water stays. */
const KEEP = 0.7;

interface Candidate {
  id: string;
  mask: Uint8Array;
  share: number;
}

let cache: { tileset: string; list: Candidate[] } | null = null;

/** Every facing of every water tile in the active tileset, with its water mask. */
function candidates(): Candidate[] {
  if (cache?.tileset === catalog.tileset && cache.list.length) return cache.list;
  const list: Candidate[] = [];
  for (const base of catalog.bases.ground) {
    for (const dir of DIRS) {
      const id = pieceId(base, dir);
      const boxes = catalog.pieces[id]?.water;
      if (!boxes?.length) continue;
      list.push({ id, mask: maskOf(boxes), share: shareOf(boxes) });
    }
  }
  cache = { tileset: catalog.tileset, list };
  return list;
}

function maskOf(boxes: { x0: number; y0: number; x1: number; y1: number }[]): Uint8Array {
  const mask = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const cx = (x + 0.5) / N;
      const cy = (y + 0.5) / N;
      if (boxes.some((b) => cx >= b.x0 && cx < b.x1 && cy >= b.y0 && cy < b.y1)) mask[y * N + x] = 1;
    }
  }
  return mask;
}

function shareOf(boxes: { x0: number; y0: number; x1: number; y1: number }[]): number {
  return boxes.reduce((sum, b) => sum + (b.x1 - b.x0) * (b.y1 - b.y0), 0);
}

/** Water for shore purposes. Off the map counts as water, so ponds at the edge run on out. */
function wet(map: TownMap, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= map.cols || y >= map.rows) return true;
  return isWaterGround(groundAt(map, x, y));
}

/** The water outline a cell should show: water everywhere except within REACH of a land neighbour. */
function wantedMask(map: TownMap, cx: number, cy: number): Uint8Array {
  const want = new Uint8Array(N * N).fill(1);
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if ((dx || dy) && !wet(map, cx + dx, cy + dy)) {
        for (let y = 0; y < N; y++) {
          for (let x = 0; x < N; x++) {
            const px = (x + 0.5) / N;
            const py = (y + 0.5) / N;
            // Distance from the sub-cell's centre to the neighbouring cell's square.
            const ddx = dx < 0 ? px : dx > 0 ? 1 - px : 0;
            const ddy = dy < 0 ? py : dy > 0 ? 1 - py : 0;
            if (Math.hypot(ddx, ddy) < REACH) want[y * N + x] = 0;
          }
        }
      }
    }
  }
  return want;
}

/** Mismatch between a tile and the wanted outline; the rim counts double, since that's where tiles meet. */
function score(mask: Uint8Array, want: Uint8Array): number {
  let s = 0;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (mask[y * N + x] === want[y * N + x]) continue;
      s += x === 0 || y === 0 || x === N - 1 || y === N - 1 ? 2 : 1;
    }
  }
  return s;
}

/** Give one water cell the tile that fits its neighbours. Land cells are left alone. */
export function shoreCell(map: TownMap, x: number, y: number, rand: () => number = Math.random): void {
  if (x < 0 || y < 0 || x >= map.cols || y >= map.rows) return;
  const here = groundAt(map, x, y);
  if (!isWaterGround(here)) return;
  const list = candidates();
  if (!list.length) return;
  const want = wantedMask(map, x, y);
  if (want.every((v) => v === 1)) {
    // Open water: keep a tile that's (nearly) all water, else make it all water.
    if ((list.find((c) => c.id === here)?.share ?? 0) >= KEEP) return;
  }
  let best: Candidate[] = [];
  let bestScore = Infinity;
  for (const c of list) {
    const s = score(c.mask, want);
    if (s < bestScore) {
      bestScore = s;
      best = [c];
    } else if (s === bestScore) best.push(c);
  }
  // Keep the current tile when it is one of the best fits, so repainting doesn't flicker.
  if (best.some((c) => c.id === here)) return;
  const pick = best[Math.floor(rand() * best.length)];
  if (pick) setGround(map, x, y, pick.id);
}

/** Re-fit the shores of these cells and their neighbours (the whole map when left out). */
export function fixShores(map: TownMap, cells?: Iterable<{ x: number; y: number }>, rand: () => number = Math.random): void {
  if (!cells) {
    for (let x = 0; x < map.cols; x++) for (let y = 0; y < map.rows; y++) shoreCell(map, x, y, rand);
    return;
  }
  const seen = new Set<string>();
  for (const c of cells) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const k = `${c.x + dx},${c.y + dy}`;
        if (seen.has(k)) continue;
        seen.add(k);
        shoreCell(map, c.x + dx, c.y + dy, rand);
      }
    }
  }
}
