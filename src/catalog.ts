import { loadCollision } from './collision';
import type { Dir, FxDef, Piece, PieceCat } from './types';

/** The tileset maps are built from, under assets/tilesets. */
export const TILESET = 'zombiecity1';
/** The zombie pack, under assets/characters. */
export const ZOMBIE_PACK = 'zombiepack1';
/** The player's sheets, under assets/characters. */
export const PLAYER = 'player';
/** Ground a cell shows until something is painted on it. */
export const DEFAULT_GROUND = 'Ground A1_N';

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
  /** Sheet name to its file under assets/characters. */
  sheets: Record<string, string>;
}

export interface Catalog {
  /** Piece id ("Wall A1_N") to its sprite and collision. */
  pieces: Record<string, Piece>;
  /** Piece names per category, in palette order. */
  bases: Record<PieceCat, string[]>;
  looks: Record<string, ZombieLook>;
  fx: Record<string, FxDef>;
  player: PlayerLook | null;
}

export const catalog: Catalog = {
  pieces: {},
  bases: { ground: [], decals: [], walls: [], details: [], flora: [], props: [], vehicles: [] },
  looks: {},
  fx: {},
  player: null,
};

const images = new Map<string, HTMLImageElement>();

export function image(src: string): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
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
  if (ready || typeof Image === 'undefined') return Promise.resolve();
  const img = images.get(src)!;
  return new Promise((resolve) => {
    img.addEventListener('load', () => resolve(), { once: true });
    img.addEventListener('error', () => resolve(), { once: true });
  });
}

async function getJson(url: string): Promise<Record<string, unknown>> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`failed to load ${url}`);
  return res.json() as Promise<Record<string, unknown>>;
}

/** Fill the catalog from the manifests scripts/build-assets.mjs writes. */
export function setManifests(tileset: Record<string, unknown>, zombies: Record<string, unknown>, player?: Record<string, unknown>): void {
  catalog.pieces = (tileset.pieces ?? {}) as Record<string, Piece>;
  const bases = (tileset.bases ?? {}) as Partial<Record<PieceCat, string[]>>;
  for (const cat of Object.keys(catalog.bases) as PieceCat[]) catalog.bases[cat] = bases[cat] ?? [];
  catalog.looks = (zombies.looks ?? {}) as Record<string, ZombieLook>;
  catalog.fx = (zombies.fx ?? {}) as Record<string, FxDef>;
  catalog.player = player?.sheets ? (player as unknown as PlayerLook) : null;
}

export async function loadCatalog(): Promise<void> {
  const [tileset, zombies, player] = await Promise.all([
    getJson(`/assets/tilesets/${TILESET}/tileset.json`),
    getJson(`/assets/characters/${ZOMBIE_PACK}/zombies.json`),
    getJson(`/assets/characters/${PLAYER}/player.json`).catch(() => undefined),
    loadCollision(),
  ]);
  setManifests(tileset, zombies, player);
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
  return `/assets/tilesets/${TILESET}/${file}`;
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
