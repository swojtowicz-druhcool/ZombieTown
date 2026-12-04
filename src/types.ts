/** Which way a piece faces. Each tileset piece comes drawn in all four. */
export type Dir = 'N' | 'E' | 'S' | 'W';

export const DIRS: readonly Dir[] = ['N', 'E', 'S', 'W'];

/** Placeable piece categories, one editor layer each. */
export type ObjCat = 'walls' | 'details' | 'flora' | 'props' | 'vehicles';

export const OBJ_CATS: readonly ObjCat[] = ['walls', 'details', 'flora', 'props', 'vehicles'];

/** Every piece category in a tileset, ground and decals included. */
export type PieceCat = 'ground' | 'decals' | ObjCat;

export type LayerId = PieceCat;

export interface MapObject {
  cat: ObjCat;
  /** Piece name without its facing, like "Wall A1". */
  name: string;
  dir: Dir;
  gx: number;
  gy: number;
}

export interface Decal {
  name: string;
  dir: Dir;
  /** Origin of the decal's cell canvas. May be fractional, so splats sit anywhere. */
  gx: number;
  gy: number;
}

export interface TownMap {
  version: 2;
  tileset: string;
  cols: number;
  rows: number;
  /** Ground piece id per cell, keyed "x,y", like "Ground B1_N". Missing cells use the map's default. */
  ground: Record<string, string>;
  decals: Decal[];
  objects: MapObject[];
  /** How the map was last generated, so the editor's Regenerate starts from the same settings. */
  gen?: GenSettings;
}

/** Things the generator scatters, each with a density slider in the editor. */
export type DensityKey = 'buildings' | 'barricades' | 'vehicles' | 'props' | 'trees' | 'plants' | 'splats' | 'water';

export interface GenSettings {
  kind: string;
  /** Cells per side: maps are square. */
  size: number;
  /** Per thing: 1 is the map type's usual amount, 0 none, 3 three times as much. */
  density: Record<DensityKey, number>;
}

/** A tileset piece drawn in one facing. Pixel anchor sits on the footprint's north corner. */
export interface SpriteDef {
  file: string;
  size: [number, number];
  anchor: [number, number];
  footprint: [number, number];
}

export interface Piece extends SpriteDef {
  cat: PieceCat;
  base: string;
  dir: Dir;
  /** Default collision, in cells from the footprint's north corner. */
  boxes: { x0: number; y0: number; x1: number; y1: number }[];
  /** Wall pieces: the cell edges they stand on, from n (y = 0), e (x = 1), s (y = 1), w (x = 0). */
  edges?: string;
  /** Ground pieces: where the tile shows water, in cells. Water slows and unsteadies whoever wades in. */
  water?: { x0: number; y0: number; x1: number; y1: number }[];
}

/** A strip of square frames played once, like a blood splash. */
export interface FxDef {
  file: string;
  frames: number;
  frame_size: [number, number];
  anchor: [number, number];
  group: string;
}

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}
