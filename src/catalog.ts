import { loadCollision } from './collision';
import type { Dir, FxDef, Piece, PieceCat } from './types';

/** The tilesets under assets/tilesets. A new level picks one; each map remembers its own. */
export const TILESETS = [
  { id: 'zombiecity1', label: 'City', ground: 'Ground A1_N' },
  { id: 'zombierural1', label: 'Rural', ground: 'Ground G1_N' },
] as const;
export type TilesetId = (typeof TILESETS)[number]['id'];
/** The tileset of maps that don't say. */
export const DEFAULT_TILESET: TilesetId = 'zombiecity1';
/** The zombie pack, under assets/characters. */
export const ZOMBIE_PACK = 'zombiepack1';
/** The player's sheets, under assets/characters. */
export const PLAYER = 'player';

export function isTilesetId(value: unknown): value is TilesetId {
  return TILESETS.some((t) => t.id === value);
}

/** Ground a cell shows until something is painted on it. */
export function defaultGround(tileset: string = catalog.tileset): string {
  return TILESETS.find((t) => t.id === tileset)?.ground ?? TILESETS[0].ground;
}

/**
 * Ground tiles that already mix two terrains (grass patches on dirt, asphalt worn through to
 * dirt), per tileset, and the full tile each one stands for: the one that covers most of it.
 * Edges between terrains are drawn when the ground is (src/terrain.ts), and that only looks
 * right over full tiles, so these stay out of the editor and the generator, and maps that use
 * them load with the full tile instead.
 */
export const MIXED_GROUND: Record<string, Record<string, string>> = {
  zombierural1: mixed({
    'Ground G1': ['G2', 'G7'],
    'Ground B1': ['B5', 'B6', 'B8', 'B9', 'B10', 'B12', 'B13'],
    'Ground E1': ['E2', 'E4', 'E7'],
    'Ground E8': ['G3', 'G4', 'G5', 'G6', 'G8', 'G9', 'G10', 'B2', 'B3', 'B4', 'B7', 'B11', 'E3', 'E5', 'E6', 'E9', 'E10'],
  }),
};

function mixed(byFull: Record<string, string[]>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [full, list] of Object.entries(byFull)) for (const s of list) out[`Ground ${s}`] = full;
  return out;
}

/** True for a ground base name that mixes two terrains in its tileset. */
export function isMixedGround(base: string, tileset: string = catalog.tileset): boolean {
  return !!MIXED_GROUND[tileset]?.[base];
}

/** A ground piece id with a mixed tile swapped for its full one, same facing. */
export function fullGround(id: string, tileset: string): string {
  const full = MIXED_GROUND[tileset]?.[id.slice(0, -2)];
  return full ? `${full}${id.slice(-2)}` : id;
}

/** One zombie look: its animation sheets (8 facing rows of `frames` square cells). */
export interface ZombieLook {
  cell: number;
  frames: number;
  /** Where the feet are in a cell, in sheet pixels. */
  foot: [number, number];
  /** Typical figure height in sheet pixels, to size every look the same. */
  height: number;
  walk: string[];
  attack: string[];
  die: string[];
}

/** The player's animation sheets by name (Idle, Run, RunAttack, Die...), same layout as zombie sheets. */
export interface PlayerLook {
  cell: number;
  frames: number;
  foot: [number, number];
  height: number;
  /** Per facing, the gun's muzzle as [x, y] sheet pixels from the feet (npm run assets measures it). */
  muzzle?: [number, number][];
  /** Sheet name to its file under assets/characters. */
  sheets: Record<string, string>;
}

/** On-screen height of the player, in world units, like ZOMBIE_H. */
export const PLAYER_H = 80;

/** The sheet row (of 8) for a screen angle. */
export function facingRow(face: number): number {
  return ((Math.round(face / (Math.PI / 4)) % 8) + 8) % 8;
}

/** The player's muzzle for a facing, in world units on screen from the feet; null before the art loads. */
export function muzzleAt(face: number): { x: number; y: number } | null {
  const look = catalog.player;
  const m = look?.muzzle?.[facingRow(face)];
  if (!look || !m) return null;
  const k = PLAYER_H / Math.max(1, look.height);
  return { x: m[0] * k, y: m[1] * k };
}

export interface Catalog {
  /** The tileset the pieces below come from. */
  tileset: string;
  /** Piece id ("Wall A1_N") to its sprite and collision. */
  pieces: Record<string, Piece>;
  /** Piece names per category, in palette order. */
  bases: Record<PieceCat, string[]>;
  looks: Record<string, ZombieLook>;
  fx: Record<string, FxDef>;
  player: PlayerLook | null;
}

export const catalog: Catalog = {
  tileset: DEFAULT_TILESET,
  pieces: {},
  bases: { ground: [], decals: [], walls: [], details: [], flora: [], props: [], vehicles: [] },
  looks: {},
  fx: {},
  player: null,
};

const images = new Map<string, HTMLImageElement>();
/** Images decoded and ready to draw; until then `image` reports them as not loaded. */
const decoded = new Set<HTMLImageElement>();
const pending = new Map<string, Promise<void>>();

/**
 * An image ready to draw, or null while it loads. It counts as loaded only once decoded:
 * a sprite sheet decodes to megabytes, and drawing it first would decode it there and then,
 * stalling that frame. `decode()` does the work off the main thread instead.
 */
export function image(src: string): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  let img = images.get(src);
  if (!img) {
    const el = new Image();
    img = el;
    el.src = src;
    images.set(src, el);
    const done = () => {
      if (el.naturalWidth > 0) decoded.add(el);
    };
    pending.set(
      src,
      el.decode().then(done, () =>
        // decode() can refuse an image that loads fine (or not exist); then wait for load.
        el.complete
          ? done()
          : new Promise<void>((resolve) => {
              el.addEventListener('load', () => resolve(done()), { once: true });
              el.addEventListener('error', () => resolve(), { once: true });
            }),
      ),
    );
  }
  return decoded.has(img) ? img : null;
}

export function loadImage(src: string): Promise<void> {
  if (image(src) || typeof Image === 'undefined') return Promise.resolve();
  return pending.get(src) ?? Promise.resolve();
}

async function getJson(url: string): Promise<Record<string, unknown>> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`failed to load ${url}`);
  return res.json() as Promise<Record<string, unknown>>;
}

/** Make a tileset manifest the active one: its pieces fill the catalog. */
export function setTileset(manifest: Record<string, unknown>): void {
  catalog.tileset = typeof manifest.name === 'string' ? manifest.name : DEFAULT_TILESET;
  catalog.pieces = (manifest.pieces ?? {}) as Record<string, Piece>;
  const bases = (manifest.bases ?? {}) as Partial<Record<PieceCat, string[]>>;
  for (const cat of Object.keys(catalog.bases) as PieceCat[]) catalog.bases[cat] = bases[cat] ?? [];
}

const tilesetCache = new Map<string, Promise<Record<string, unknown>>>();

/** Load a tileset's manifest once, and make it the active one. */
export async function useTileset(id: string): Promise<void> {
  const name = isTilesetId(id) ? id : DEFAULT_TILESET;
  if (catalog.tileset === name && Object.keys(catalog.pieces).length) return;
  let manifest = tilesetCache.get(name);
  if (!manifest) {
    manifest = getJson(`/assets/tilesets/${name}/tileset.json`);
    tilesetCache.set(name, manifest);
  }
  setTileset(await manifest);
}

/** Fill the catalog from the manifests scripts/build-assets.mjs writes. */
export function setManifests(tileset: Record<string, unknown>, zombies: Record<string, unknown>, player?: Record<string, unknown>): void {
  setTileset(tileset);
  catalog.looks = (zombies.looks ?? {}) as Record<string, ZombieLook>;
  catalog.fx = (zombies.fx ?? {}) as Record<string, FxDef>;
  catalog.player = player?.sheets ? (player as unknown as PlayerLook) : null;
}

export async function loadCatalog(): Promise<void> {
  const [zombies, player] = await Promise.all([
    getJson(`/assets/characters/${ZOMBIE_PACK}/zombies.json`),
    getJson(`/assets/characters/${PLAYER}/player.json`).catch(() => undefined),
    loadCollision(),
    useTileset(DEFAULT_TILESET),
  ]);
  catalog.looks = (zombies.looks ?? {}) as Record<string, ZombieLook>;
  catalog.fx = (zombies.fx ?? {}) as Record<string, FxDef>;
  catalog.player = player?.sheets ? (player as unknown as PlayerLook) : null;
}

export function pieceId(base: string, dir: Dir): string {
  return `${base}_${dir}`;
}

export function piece(base: string, dir: Dir): Piece | undefined {
  return catalog.pieces[pieceId(base, dir)];
}

export function pieceById(id: string): Piece | undefined {
  return catalog.pieces[id];
}

/** The base name and facing of a piece id. */
export function splitId(id: string): { base: string; dir: Dir } {
  return { base: id.slice(0, -2), dir: id.slice(-1) as Dir };
}

/** Footprint in cells. Square pieces turn in place, so facing doesn't change it. */
export function footprintOf(base: string, dir: Dir): [number, number] {
  return piece(base, dir)?.footprint ?? [1, 1];
}

export function tileUrl(file: string): string {
  return encodeURI(`/assets/tilesets/${catalog.tileset}/${file}`);
}

export function pieceUrl(id: string): string {
  const def = catalog.pieces[id];
  return tileUrl(def?.file ?? `${id}.png`);
}

export function packUrl(file: string): string {
  return `/assets/characters/${ZOMBIE_PACK}/${file}`;
}

/** A file under assets/characters, as the player manifest names them. */
export function charUrl(file: string): string {
  return `/assets/characters/${file}`;
}
