import { catalog, groundUrl, image } from './catalog';
import {
  buildTileIndex,
  classifyUv,
  insideDiamond,
  pixelToUv,
  resolveGround,
  type CornerTerrains,
  type GroundResolve,
  type TileIndex,
} from './terrain';

export interface TerrainCacheStats {
  entries: number;
  hits: number;
  misses: number;
  authored: number;
  composites: number;
  solids: number;
  fallbacks: number;
}

interface Entry {
  canvas: HTMLCanvasElement;
  mode: GroundResolve['mode'];
  fallback: boolean;
  detail: string;
}

const cache = new Map<string, Entry>();
let indexCache: TileIndex | null = null;
const solids = new Map<string, HTMLCanvasElement>();
let asphalt: HTMLCanvasElement | null = null;
const stats = { hits: 0, misses: 0, authored: 0, composites: 0, solids: 0, fallbacks: 0 };

export function terrainCacheStats(): TerrainCacheStats {
  return { entries: cache.size, ...stats };
}

export function clearTerrainCache(): void {
  cache.clear();
  solids.clear();
  indexCache = null;
  asphalt = null;
  stats.hits = 0;
  stats.misses = 0;
  stats.authored = 0;
  stats.composites = 0;
  stats.solids = 0;
  stats.fallbacks = 0;
}

function tileIndex(): TileIndex {
  if (!indexCache || (indexCache.authored.size === 0 && Object.keys(catalog.tiles).length > 0)) {
    indexCache = buildTileIndex(catalog.pairs, catalog.tiles);
  }
  return indexCache;
}

export function terrainEntry(corners: CornerTerrains, count = true): Entry | null {
  const index = tileIndex();
  const resolved = resolveGround(corners, index);
  const key = `${resolved.mode}:${resolved.id}`;
  const hit = cache.get(key);
  if (hit) {
    if (count) stats.hits += 1;
    return hit;
  }
  const built = build(resolved, index.order);
  if (!built) return null;
  cache.set(key, built);
  stats.misses += 1;
  if (built.mode === 'authored') stats.authored += 1;
  else if (built.mode === 'composite') stats.composites += 1;
  else stats.solids += 1;
  if (built.fallback) stats.fallbacks += 1;
  return built;
}

export function terrainCanvas(corners: CornerTerrains): HTMLCanvasElement | null {
  return terrainEntry(corners)?.canvas ?? null;
}

function build(resolved: GroundResolve, order: readonly string[]): Entry | null {
  if (resolved.mode === 'solid') {
    const canvas = solidCanvas(resolved.id);
    if (!canvas) return null;
    const known = resolved.id === 'asphalt' || Boolean(catalog.tiles[resolved.id]);
    const fallback = resolved.id === 'asphalt' ? asphaltFallback : !known;
    const detail = resolved.id === 'asphalt' && asphaltFallback
      ? 'asphalt flat fallback'
      : fallback
        ? `${resolved.id} used grass`
        : resolved.id === 'asphalt'
          ? 'rebuilt asphalt'
          : resolved.detail;
    return { canvas, mode: 'solid', fallback, detail };
  }
  if (resolved.mode === 'authored') {
    const img = image(groundUrl(resolved.id));
    if (!img) return null;
    const sealed = seal(img);
    if (sealed.cover >= 0.9) {
      return { canvas: sealed.canvas, mode: 'authored', fallback: false, detail: resolved.detail };
    }
    const composite = compositeCanvas(resolved.corners, order);
    if (!composite) return null;
    return { canvas: composite, mode: 'composite', fallback: true, detail: `bad coverage ${resolved.id}` };
  }
  const canvas = compositeCanvas(resolved.corners, order);
  if (!canvas) return null;
  return { canvas, mode: 'composite', fallback: resolved.fallback, detail: resolved.detail };
}

let asphaltFallback = false;

function solidCanvas(name: string): HTMLCanvasElement | null {
  const cached = solids.get(name);
  if (cached) return cached;
  if (name === 'asphalt') {
    const built = buildAsphalt();
    if (!built) return null;
    solids.set(name, built);
    return built;
  }
  const img = (catalog.tiles[name] ? image(groundUrl(name)) : null) ?? image(groundUrl('grass'));
  if (!img) return null;
  const sealed = seal(img);
  solids.set(name, sealed.canvas);
  return sealed.canvas;
}

/** The shipped asphalt.png is a half-empty tile. Rebuild the diamond from a real asphalt transition. */
function buildAsphalt(): HTMLCanvasElement | null {
  if (asphalt) return asphalt;
  const donor = image(groundUrl('at_grass_asphalt_esw'));
  const grass = image(groundUrl('grass'));
  if (!donor || !grass) return null;
  const width = donor.naturalWidth;
  const height = donor.naturalHeight;
  const donorData = pixelsOf(donor);
  const grassData = pixelsOf(grass);
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx) return null;
  const imageData = ctx.createImageData(width, height);
  const kept: { x: number; y: number }[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const uv = pixelToUv(x, y, width, height);
      const i = (y * width + x) * 4;
      if (!insideDiamond(uv.u, uv.v)) continue;
      const dist = Math.abs(donorData[i] - grassData[i])
        + Math.abs(donorData[i + 1] - grassData[i + 1])
        + Math.abs(donorData[i + 2] - grassData[i + 2]);
      if (donorData[i + 3] < 128 || dist < 36) continue;
      imageData.data[i] = donorData[i];
      imageData.data[i + 1] = donorData[i + 1];
      imageData.data[i + 2] = donorData[i + 2];
      imageData.data[i + 3] = 255;
      kept.push({ x, y });
    }
  }
  if (kept.length < 1000) {
    asphaltFallback = true;
    fillFlat(imageData, width, height, 96, 96, 93);
  } else {
    fillHoles(imageData, width, height, kept);
    asphaltFallback = false;
  }
  bleed(imageData);
  ctx.putImageData(imageData, 0, 0);
  asphalt = out;
  return out;
}

function fillFlat(data: ImageData, width: number, height: number, r: number, g: number, b: number): void {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const uv = pixelToUv(x, y, width, height);
      if (!insideDiamond(uv.u, uv.v)) continue;
      const i = (y * width + x) * 4;
      data.data[i] = r;
      data.data[i + 1] = g;
      data.data[i + 2] = b;
      data.data[i + 3] = 255;
    }
  }
}

function fillHoles(data: ImageData, width: number, height: number, kept: { x: number; y: number }[]): void {
  const copyFrom = (x: number, y: number, j: number) => {
    const i = (y * width + x) * 4;
    data.data[i] = data.data[j];
    data.data[i + 1] = data.data[j + 1];
    data.data[i + 2] = data.data[j + 2];
    data.data[i + 3] = 255;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const uv = pixelToUv(x, y, width, height);
      if (!insideDiamond(uv.u, uv.v)) continue;
      const i = (y * width + x) * 4;
      if (data.data[i + 3] > 0) continue;
      const rx = width - 1 - x;
      const ry = height - 1 - y;
      const j = (ry * width + rx) * 4;
      if (data.data[j + 3] > 0) copyFrom(x, y, j);
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const uv = pixelToUv(x, y, width, height);
      if (!insideDiamond(uv.u, uv.v)) continue;
      const i = (y * width + x) * 4;
      if (data.data[i + 3] > 0) continue;
      let best = kept[0];
      let bestD = Infinity;
      for (let k = 0; k < kept.length; k += 4) {
        const p = kept[k];
        const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      }
      if (!best) continue;
      copyFrom(x, y, (best.y * width + best.x) * 4);
    }
  }
}

function compositeCanvas(corners: CornerTerrains, order: readonly string[]): HTMLCanvasElement | null {
  const names = [...new Set(corners)];
  const sources = new Map<string, Uint8ClampedArray>();
  let width = 0;
  let height = 0;
  for (const name of names) {
    const canvas = solidCanvas(name);
    if (!canvas) return null;
    width = canvas.width;
    height = canvas.height;
    sources.set(name, pixelsOf(canvas));
  }
  const primary = sources.get(corners[0]);
  if (!primary || !width) return null;
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx) return null;
  const imageData = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const uv = pixelToUv(x, y, width, height);
      const i = (y * width + x) * 4;
      if (!insideDiamond(uv.u, uv.v)) continue;
      const picked = classifyUv(uv.u, uv.v, corners, order);
      const a = sources.get(picked.terrain) ?? primary;
      const b = sources.get(picked.second) ?? a;
      const cover = picked.cover;
      imageData.data[i] = a[i] * cover + b[i] * (1 - cover);
      imageData.data[i + 1] = a[i + 1] * cover + b[i + 1] * (1 - cover);
      imageData.data[i + 2] = a[i + 2] * cover + b[i + 2] * (1 - cover);
      imageData.data[i + 3] = 255;
    }
  }
  bleed(imageData);
  ctx.putImageData(imageData, 0, 0);
  return out;
}

function seal(img: CanvasImageSource & { naturalWidth?: number; width?: number; naturalHeight?: number; height?: number }): { canvas: HTMLCanvasElement; cover: number } {
  const width = img.naturalWidth || img.width || 0;
  const height = img.naturalHeight || img.height || 0;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx || !width) return { canvas, cover: 0 };
  ctx.drawImage(img, 0, 0);
  const imageData = ctx.getImageData(0, 0, width, height);
  let inside = 0;
  let opaque = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const uv = pixelToUv(x, y, width, height);
      const i = (y * width + x) * 4 + 3;
      if (!insideDiamond(uv.u, uv.v)) {
        imageData.data[i] = 0;
        continue;
      }
      inside += 1;
      if (imageData.data[i] > 128) opaque += 1;
    }
  }
  bleed(imageData);
  ctx.putImageData(imageData, 0, 0);
  return { canvas, cover: inside ? opaque / inside : 0 };
}

function pixelsOf(src: CanvasImageSource & { naturalWidth?: number; width?: number; naturalHeight?: number; height?: number }): Uint8ClampedArray {
  const width = src.naturalWidth || src.width || 0;
  const height = src.naturalHeight || src.height || 0;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return new Uint8ClampedArray(width * height * 4);
  ctx.drawImage(src, 0, 0);
  return ctx.getImageData(0, 0, width, height).data;
}

/** Copy neighbor color into transparent pixels so scaling does not blend in the green matte. */
function bleed(data: ImageData): void {
  const { width, height } = data;
  const src = data.data;
  for (let pass = 0; pass < 2; pass++) {
    const copy = new Uint8ClampedArray(src);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if (src[i + 3] > 0) continue;
        let r = 0;
        let g = 0;
        let b = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
            const j = (yy * width + xx) * 4;
            if (copy[j + 3] === 0) continue;
            r += copy[j];
            g += copy[j + 1];
            b += copy[j + 2];
            n += 1;
          }
        }
        if (!n) continue;
        src[i] = r / n;
        src[i + 1] = g / n;
        src[i + 2] = b / n;
      }
    }
  }
}
