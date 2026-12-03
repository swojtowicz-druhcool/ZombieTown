import { loadCollision } from './collision';
import type { FxDef, ObjCat, SpriteDef } from './types';

export const RES = '@256';

export interface GroundTileDef {
  file: string;
  size: [number, number];
  anchor: [number, number];
  corners?: { n: string; e: string; s: string; w: string };
}

export interface Catalog {
  pairs: [string, string][];
  tiles: Record<string, GroundTileDef>;
  objects: Record<ObjCat, Record<string, SpriteDef>>;
  walls: Record<string, SpriteDef>;
  decals: Record<string, SpriteDef>;
  fx: Record<string, FxDef>;
}

export const catalog: Catalog = {
  pairs: [],
  tiles: {},
  objects: { buildings: {}, props: {}, vehicles: {}, camp: {} },
  walls: {},
  decals: {},
  fx: {},
};

const images = new Map<string, HTMLImageElement>();

export function image(src: string): HTMLImageElement | null {
  let img = images.get(src);
  if (!img) {
    img = new Image();
    img.src = src;
    images.set(src, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

export function loadImage(src: string): Promise<void> {
  const ready = image(src);
  if (ready) return Promise.resolve();
  const img = images.get(src)!;
  return new Promise((resolve) => {
    img.onload = () => resolve();
    img.onerror = () => resolve();
  });
}

async function getJson(url: string): Promise<Record<string, unknown>> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`failed to load ${url}`);
  return res.json() as Promise<Record<string, unknown>>;
}

export async function loadCatalog(): Promise<void> {
  const [tiles, buildings, props, vehicles, camp, barricades, decals, fx] = await Promise.all([
    getJson('/assets/tiles/tiles.json'),
    getJson('/assets/buildings/buildings.json'),
    getJson('/assets/props/props.json'),
    getJson('/assets/vehicles/vehicles.json'),
    getJson('/assets/camp/camp.json'),
    getJson('/assets/barricades/barricades.json'),
    getJson('/assets/decals/decals.json'),
    getJson('/assets/fx/fx.json'),
    loadCollision(),
  ]);
  catalog.pairs = tiles.pairs as [string, string][];
  catalog.tiles = (tiles[RES] ?? {}) as Record<string, GroundTileDef>;
  catalog.objects.buildings = (buildings[RES] ?? {}) as Record<string, SpriteDef>;
  catalog.objects.props = (props[RES] ?? {}) as Record<string, SpriteDef>;
  catalog.objects.vehicles = (vehicles[RES] ?? {}) as Record<string, SpriteDef>;
  catalog.objects.camp = (camp[RES] ?? {}) as Record<string, SpriteDef>;
  catalog.walls = (barricades[RES] ?? {}) as Record<string, SpriteDef>;
  catalog.decals = (decals[RES] ?? {}) as Record<string, SpriteDef>;
  catalog.fx = (fx[RES] ?? {}) as Record<string, FxDef>;
}

export function sprite(cat: ObjCat, name: string): SpriteDef | undefined {
  return catalog.objects[cat][name];
}

/** A mirrored piece covers the same cells with its two axes swapped. */
export function footprintOf(cat: ObjCat, name: string, flip = false): [number, number] {
  const [a, b] = sprite(cat, name)?.footprint ?? [1, 1];
  return flip ? [b, a] : [a, b];
}

export function assetUrl(cat: string, file: string): string {
  return `/assets/${cat}/${file}`;
}

export function groundUrl(name: string): string {
  return `/assets/tiles/${RES}/${name}.png`;
}

export function decalUrl(name: string): string {
  return `/assets/decals/${RES}/${name}.png`;
}

export function fxUrl(def: FxDef): string {
  const file = def.file.split('/').pop() ?? def.file;
  return `/assets/fx/${RES}/${file}`;
}

/** Base ground types declared by the tileset pairs, in first-seen order. */
export function terrainNames(): string[] {
  const names: string[] = [];
  for (const [base, over] of catalog.pairs) {
    if (!names.includes(base)) names.push(base);
    if (!names.includes(over)) names.push(over);
  }
  return names;
}
