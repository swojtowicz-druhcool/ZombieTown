export type Terrain = 'grass' | 'dirt' | 'rubble' | 'sidewalk' | 'asphalt' | 'lot';

export type ObjCat = 'buildings' | 'props' | 'vehicles' | 'camp';

export type WallType = 'plank' | 'sand' | 'chain';

export type LayerId =
  | 'ground'
  | 'roads'
  | 'decals'
  | 'buildings'
  | 'props'
  | 'vehicles'
  | 'barricades'
  | 'camp';

export interface MapObject {
  cat: ObjCat;
  name: string;
  gx: number;
  gy: number;
  /** Mirrored left-right. In this iso view that turns a north–south piece to face west–east. */
  flip?: boolean;
}

export interface Wall {
  gx: number;
  gy: number;
  type: WallType;
  gate: 'x' | 'y' | null;
}

export interface Mark {
  name: string;
  gx: number;
  gy: number;
  /** Mirrored left-right. In this iso view that turns a north–south piece to face west–east. */
  flip?: boolean;
}

export interface Decal {
  name: string;
  gx: number;
  gy: number;
  /** Mirrored left-right. In this iso view that turns a north–south piece to face west–east. */
  flip?: boolean;
}

export interface TownMap {
  version: 1;
  cols: number;
  rows: number;
  vertices: Record<string, string>;
  marks: Mark[];
  decals: Decal[];
  objects: MapObject[];
  walls: Wall[];
}

export interface SpriteDef {
  file: string;
  size: [number, number];
  anchor: [number, number];
  footprint?: [number, number];
  fx_points?: Record<string, [number, number]>;
  kind?: string;
}

export interface FxDef {
  frames: number;
  frame_size: [number, number];
  fps: number;
  loop: boolean;
  anchor: [number, number];
  file: string;
}

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}
