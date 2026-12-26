import type { Item, Point, Rect } from './types';

export const round = (n: number) => Math.round(n * 10) / 10;
export const clamp = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, n));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const center = (r: Rect): Point => ({
  x: r.x + r.w / 2,
  y: r.y + r.h / 2
});

/** Same text in, same number out: 0 up to 1. */
export function hash(text: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** A small repeatable random source. */
export function random(seed: number) {
  let a = Math.floor(seed * 4294967296) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rotate(p: Point, c: Point, degrees: number): Point {
  if (!degrees) return p;
  const a = (degrees * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const x = p.x - c.x;
  const y = p.y - c.y;
  return { x: c.x + x * cos - y * sin, y: c.y + x * sin + y * cos };
}

export function rotatedBounds(r: Rect, degrees: number): Rect {
  if (!degrees) return r;
  const a = Math.abs((degrees * Math.PI) / 180);
  const cos = Math.abs(Math.cos(a));
  const sin = Math.abs(Math.sin(a));
  const w = r.w * cos + r.h * sin;
  const h = r.w * sin + r.h * cos;
  return { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h };
}

/** The upright box around an item, wherever its position says it is. */
export function boundsOf(item: Item): Rect {
  if (item.kind === 'arrow') {
    const a = item.from ?? { x: item.x, y: item.y };
    const b = item.to ?? a;
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.abs(a.x - b.x),
      h: Math.abs(a.y - b.y)
    };
  }
  return rotatedBounds(item, item.rot);
}

export function union(rects: Iterable<Rect>): Rect | null {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const r of rects) {
    x1 = Math.min(x1, r.x);
    y1 = Math.min(y1, r.y);
    x2 = Math.max(x2, r.x + r.w);
    y2 = Math.max(y2, r.y + r.h);
  }
  return x1 === Infinity ? null : { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export const grow = (r: Rect, by: number): Rect => ({
  x: r.x - by,
  y: r.y - by,
  w: r.w + by * 2,
  h: r.h + by * 2
});

export const overlaps = (a: Rect, b: Rect, slack = 0) =>
  a.x + slack < b.x + b.w &&
  b.x + slack < a.x + a.w &&
  a.y + slack < b.y + b.h &&
  b.y + slack < a.y + a.h;

export const contains = (r: Rect, p: Point) =>
  p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

/** The empty space between 2 boxes; 0 when they touch. */
export function gapBetween(a: Rect, b: Rect): number {
  const dx = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w));
  const dy = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h));
  return Math.hypot(dx, dy);
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length
    ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / length, 0, 1)
    : 0;
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}

/** Finds nearby boxes without comparing every pair. */
export class Grid<T> {
  private cells = new Map<string, T[]>();
  constructor(private size = 240) {}
  private each(r: Rect, visit: (key: string) => void) {
    const x2 = Math.floor((r.x + r.w) / this.size);
    const y2 = Math.floor((r.y + r.h) / this.size);
    for (let x = Math.floor(r.x / this.size); x <= x2; x++)
      for (let y = Math.floor(r.y / this.size); y <= y2; y++)
        visit(`${x},${y}`);
  }
  add(r: Rect, value: T) {
    this.each(r, (key) => {
      const cell = this.cells.get(key);
      if (cell) cell.push(value);
      else this.cells.set(key, [value]);
    });
  }
  near(r: Rect): Set<T> {
    const found = new Set<T>();
    this.each(r, (key) => {
      for (const value of this.cells.get(key) ?? []) found.add(value);
    });
    return found;
  }
}
