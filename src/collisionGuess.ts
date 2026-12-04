import type { CollisionBox } from './collision';
import { ART, gridToWorld } from './iso';
import type { SpriteDef } from './types';

/** Samples per cell along each axis. */
const RES = 16;
/** Pixels at least this opaque count as the piece; soft drop shadows fall below it. */
const ALPHA = 160;
/** A slice of ground counts when it is at least this share as covered as the fullest slice. */
const SLICE = 0.5;

const alphaCache = new Map<HTMLImageElement, { w: number; h: number; data: Uint8ClampedArray } | null>();

function alphaOf(img: HTMLImageElement) {
  if (alphaCache.has(img)) return alphaCache.get(img) ?? null;
  let out: { w: number; h: number; data: Uint8ClampedArray } | null = null;
  try {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (g) {
      g.drawImage(img, 0, 0);
      out = { w: c.width, h: c.height, data: g.getImageData(0, 0, c.width, c.height).data };
    }
  } catch {
    out = null;
  }
  alphaCache.set(img, out);
  return out;
}

/** First and last index (inclusive) whose count reaches `SLICE` of the largest, or null when all are empty. */
function span(counts: number[]): [number, number] | null {
  const peak = Math.max(...counts);
  if (peak <= 0) return null;
  const min = peak * SLICE;
  const first = counts.findIndex((c) => c >= min);
  let last = counts.length - 1;
  while (last > first && (counts[last] ?? 0) < min) last--;
  return [first, last];
}

/**
 * Guess the ground area a piece blocks from its sprite.
 *
 * A ground point is "covered" when the sprite pixel drawn over it is opaque. Ground in
 * front of the piece can only be covered by the piece itself, so the front edges
 * (x1, y1) come straight from the covered area, and may reach past the footprint.
 * Ground behind it is hidden by anything tall, so the back edges (x0, y0) can't be
 * seen: they assume the piece sits centred in its footprint.
 */
export function guessBox(def: SpriteDef, img: HTMLImageElement, step: number, margin: number): CollisionBox | null {
  const px = alphaOf(img);
  if (!px) return null;
  const fp = def.footprint ?? [1, 1];
  // Art is drawn ART times larger than its pixels, with its anchor on the footprint's north corner.
  const sx = px.w / (def.size[0] * ART);
  const sy = px.h / (def.size[1] * ART);
  const left = -def.anchor[0] * ART;
  const top = -def.anchor[1] * ART;

  const nx = (fp[0] + margin) * RES;
  const ny = (fp[1] + margin) * RES;
  const cols = new Array<number>(nx).fill(0);
  const rows = new Array<number>(ny).fill(0);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      const w = gridToWorld((i + 0.5) / RES, (j + 0.5) / RES);
      const x = Math.floor((w.x - left) * sx);
      const y = Math.floor((w.y - top) * sy);
      if (x < 0 || y < 0 || x >= px.w || y >= px.h) continue;
      if ((px.data[(y * px.w + x) * 4 + 3] ?? 0) < ALPHA) continue;
      cols[i] = (cols[i] ?? 0) + 1;
      rows[j] = (rows[j] ?? 0) + 1;
    }
  }
  const xs = span(cols);
  const ys = span(rows);
  if (!xs || !ys) return null;

  const q = step || 1 / 16;
  const snap = (v: number) => Math.round(v / q) * q;
  const edges = (s: [number, number], size: number): [number, number] => {
    const far = snap((s[1] + 1) / RES);
    const near = snap(Math.max(s[0] / RES, size - far));
    return near < far ? [near, far] : [Math.max(0, far - q), far];
  };
  const [x0, x1] = edges(xs, fp[0]);
  const [y0, y1] = edges(ys, fp[1]);
  return { x0, y0, x1, y1 };
}
