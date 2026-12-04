import type { Camera } from './types';

/** World units per cell. Diamonds are 2:1. Gameplay distances are all in these units. */
export const TW = 256;
export const TH = 128;
export const HW = TW / 2;
export const HH = TH / 2;

/** Width of one cell's diamond in the tileset art. Art is drawn ART times larger in world units. */
export const ART_TW = 128;
export const ART = TW / ART_TW;

export interface View {
  w: number;
  h: number;
}

/** Grid point to unscaled world pixels. P(gx, gy) matches the Dead Town demo. */
export function gridToWorld(gx: number, gy: number): { x: number; y: number } {
  return { x: (gx - gy) * HW, y: (gx + gy) * HH };
}

export function worldToGrid(x: number, y: number): { gx: number; gy: number } {
  const a = x / HW;
  const b = y / HH;
  return { gx: (a + b) / 2, gy: (b - a) / 2 };
}

export function worldToScreen(
  gx: number,
  gy: number,
  cam: Camera,
  view: View,
  shakeX = 0,
  shakeY = 0,
): { x: number; y: number } {
  const p = gridToWorld(gx, gy);
  return {
    x: (p.x - cam.x) * cam.zoom + view.w / 2 + shakeX,
    y: (p.y - cam.y) * cam.zoom + view.h / 2 + shakeY,
  };
}

export function screenToWorld(sx: number, sy: number, cam: Camera, view: View): { x: number; y: number } {
  return {
    x: (sx - view.w / 2) / cam.zoom + cam.x,
    y: (sy - view.h / 2) / cam.zoom + cam.y,
  };
}

export function screenToGrid(sx: number, sy: number, cam: Camera, view: View): { gx: number; gy: number } {
  const w = screenToWorld(sx, sy, cam, view);
  return worldToGrid(w.x, w.y);
}

/** Screen-pixel delta expressed as a grid delta (iso plane, constant screen speed). */
export function screenDeltaToGrid(sx: number, sy: number): { gx: number; gy: number } {
  return worldToGrid(sx, sy);
}

/**
 * Distance across the iso ground, scaled to screen pixels along the horizontal.
 * Points `r` away lie on the iso ellipse: r wide and r/2 tall on screen.
 */
export function groundDist(ax: number, ay: number, bx: number, by: number): number {
  return HW * Math.SQRT2 * Math.hypot(ax - bx, ay - by);
}

export function screenDist(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  const sx = (dx - dy) * HW;
  const sy = (dx + dy) * HH;
  return Math.hypot(sx, sy);
}
