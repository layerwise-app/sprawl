/**
 * Turns items into dry-erase strokes.
 *
 * A marker tip leaves several streaks at once. The middle streaks stay full;
 * the outer ones break up, more so where the hand moves fast and the tip runs
 * dry. All streaks of 1 stroke are painted together, so ink only gets darker
 * where 1 stroke crosses another.
 */
import type { Ink } from '../config';
import {
  boundsOf,
  center,
  dist,
  hash,
  lerp,
  random,
  rotate,
  round
} from './geometry';
import { smooth, TYPE, write, type Typed } from './lettering';
import type { End, Item, Point, Rect } from './types';

/** x, y, width (0-100), dryness (0-100) per point. */
export type InkStroke = { pts: number[]; nib: number; ink: Ink; seed: number };
export type Streak = { width: number; lines: number[][] };
export type Drawing = { strokes: InkStroke[]; typed: (Typed & { ink: Ink })[] };

export const INK_ALPHA = 0.88;
export const NIB = 4.6;
export const PADDING = {
  none: [7, 6],
  box: [17, 13],
  oval: [30, 20]
} as const;

export const nibFor = (item: Item) =>
  item.kind === 'ink'
    ? NIB * { s: 0.55, m: 1, l: 1.7, xl: 2.8 }[item.size]
    : { s: 2.4, m: 3.1, l: 4.4, xl: 6.2 }[item.size];

/** Sets a note's size from its words. Every note goes through here. */
export function fitNote(item: Item): void {
  const { laid } = write(item.text || ' ', item.size, item.id, item.wrap);
  const [px, py] = PADDING[item.shape ?? 'none'];
  const line = TYPE[item.size].line;
  const minimum = item.shape && item.shape !== 'none' ? 54 : 18;
  if (!item.text && item.wrap && item.shape !== 'none') {
    // An empty box or circle keeps the size it was drawn at.
    item.w = Math.max(item.wrap, minimum);
    item.h = Math.max(item.h, 30);
    return;
  }
  item.w = round(Math.max(laid.w + px * 2, minimum));
  item.h = round(Math.max(laid.h, line) + py * 2);
}

const line = (a: Point, b: Point, seed: number, wobble = 1): number[] => {
  const length = dist(a, b);
  const n = Math.max(3, Math.min(24, Math.ceil(length / 26)));
  const rnd = random(seed);
  const nx = -(b.y - a.y) / (length || 1);
  const ny = (b.x - a.x) / (length || 1);
  const bow = (rnd() - 0.5) * Math.min(6, length * 0.02) * wobble;
  const phase = rnd() * 6;
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const off =
      Math.sin(t * Math.PI) * bow + Math.sin(t * 7 + phase) * 0.5 * wobble;
    pts.push({
      x: lerp(a.x, b.x, t) + nx * off,
      y: lerp(a.y, b.y, t) + ny * off
    });
  }
  return smooth(pts, 3);
};

function inked(xy: number[], seed: number, quick = 0.4): number[] {
  const out: number[] = [];
  const n = xy.length / 2;
  const rnd = random(seed + 0.37);
  const a = rnd() * 6;
  for (let i = 0; i < n; i++) {
    const t = n > 1 ? i / (n - 1) : 0;
    out.push(
      xy[i * 2]!,
      xy[i * 2 + 1]!,
      88 + 9 * Math.sin(t * 6 + a),
      100 * quick * (0.25 + 0.75 * t) * (0.7 + 0.3 * Math.sin(t * 9 + a))
    );
  }
  return out;
}

function boxStrokes(r: Rect, seed: string): number[][] {
  const j = (salt: number, by = 2.6) => (hash(seed, salt) - 0.5) * 2 * by;
  const tl = { x: r.x + 2 + j(1), y: r.y + 2 + j(2) };
  const tr = { x: r.x + r.w - 2 + j(3), y: r.y + 2 + j(4) };
  const br = { x: r.x + r.w - 2 + j(5), y: r.y + r.h - 2 + j(6) };
  const bl = { x: r.x + 2 + j(7), y: r.y + r.h - 2 + j(8) };
  // One trip around, then the pen overshoots where it started.
  const xy = [
    ...line(tl, tr, hash(seed, 11)),
    ...line(tr, br, hash(seed, 12)),
    ...line(br, bl, hash(seed, 13)),
    ...line(bl, { x: tl.x + j(9, 3), y: tl.y - 3 + j(10, 3) }, hash(seed, 14))
  ];
  return [inked(xy, hash(seed, 15), 0.35)];
}

function ovalStrokes(r: Rect, seed: string): number[][] {
  const c = center(r);
  const pts: Point[] = [];
  const start = -2.2 + hash(seed, 1) * 0.6;
  const over = 0.35 + hash(seed, 2) * 0.35;
  const n = 22;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = start + t * (Math.PI * 2 + over);
    const drift = 1 + (t - 0.5) * 0.05 + Math.sin(t * 9 + start * 5) * 0.012;
    pts.push({
      x: c.x + Math.cos(a) * (r.w / 2 - 2) * drift,
      y: c.y + Math.sin(a) * (r.h / 2 - 2) * drift
    });
  }
  return [inked(smooth(pts, 4), hash(seed, 3), 0.5)];
}

/** Whether a point is on a thing, or closer to it than `pad`. */
function covers(item: Item, r: Rect, p: Point, pad: number): boolean {
  const c = center(r);
  const dx = Math.abs(p.x - c.x) / (r.w / 2 + pad);
  const dy = Math.abs(p.y - c.y) / (r.h / 2 + pad);
  const round = item.shape === 'oval' || item.kind === 'magnet';
  return round ? dx * dx + dy * dy <= 1 : dx <= 1 && dy <= 1;
}

export type Lookup = (id: string) => Item | undefined;

/** An arrow's real path: attached ends stop just short of their things. */
export function arrowPath(item: Item, get: Lookup): [Point, Point, Point] {
  const at = (end: End | undefined): { p: Point; on: Item | null } => {
    const found = end?.id ? get(end.id) : undefined;
    return found && !found.gone
      ? { p: center(boundsOf(found)), on: found }
      : { p: { x: end?.x ?? item.x, y: end?.y ?? item.y }, on: null };
  };
  const a = at(item.from);
  const b = at(item.to);
  const length = dist(a.p, b.p) || 1;
  const bend = (item.bend ?? 0) * length;
  const mid = {
    x: (a.p.x + b.p.x) / 2 - ((b.p.y - a.p.y) / length) * bend,
    y: (a.p.y + b.p.y) / 2 + ((b.p.x - a.p.x) / length) * bend
  };
  const whole: [Point, Point, Point] = [a.p, mid, b.p];
  if (!a.on && !b.on) return whole;
  // Walk the curve from middle to middle; keep the part between the things.
  const steps = 64;
  let t1 = 0;
  let t2 = 1;
  if (a.on) {
    const r = boundsOf(a.on);
    for (let i = 0; i <= steps; i++)
      if (covers(a.on, r, pointOn(whole, i / steps), 5)) t1 = i / steps;
  }
  if (b.on) {
    const r = boundsOf(b.on);
    for (let i = steps; i >= 0; i--)
      if (covers(b.on, r, pointOn(whole, i / steps), 8)) t2 = i / steps;
  }
  if (t2 - t1 < 0.02) {
    const t = (t1 + t2) / 2;
    t1 = Math.max(0, t - 0.03);
    t2 = Math.min(1, t + 0.03);
  }
  const u = 1 - t1;
  return [
    pointOn(whole, t1),
    {
      x: u * (1 - t2) * a.p.x + (u * t2 + t1 * (1 - t2)) * mid.x + t1 * t2 * b.p.x,
      y: u * (1 - t2) * a.p.y + (u * t2 + t1 * (1 - t2)) * mid.y + t1 * t2 * b.p.y
    },
    pointOn(whole, t2)
  ];
}

export function pointOn([a, m, b]: [Point, Point, Point], t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * a.x + 2 * u * t * m.x + t * t * b.x,
    y: u * u * a.y + 2 * u * t * m.y + t * t * b.y
  };
}

function arrowStrokes(
  path: [Point, Point, Point],
  seed: string,
  head: boolean,
  size: number
): number[][] {
  const pts: Point[] = [];
  const [a, m, b] = path;
  const length = dist(a, m) + dist(m, b);
  const n = Math.max(4, Math.min(20, Math.ceil(length / 30)));
  const sway = (hash(seed, 5) - 0.5) * Math.min(7, length * 0.03);
  for (let i = 0; i <= n; i++) {
    const p = pointOn(path, i / n);
    const off = Math.sin((i / n) * Math.PI * 2) * sway;
    pts.push({ x: p.x + off * 0.6, y: p.y + off });
  }
  const out = [inked(smooth(pts, 3), hash(seed, 6), 0.55)];
  if (head) {
    const near = pointOn(path, Math.max(0, 1 - 16 / (length || 1)));
    const angle = Math.atan2(b.y - near.y, b.x - near.x);
    const long = size * 4.4;
    const arm = (turn: number, salt: number) => ({
      x: b.x - Math.cos(angle + turn) * long * (0.88 + hash(seed, salt) * 0.3),
      y: b.y - Math.sin(angle + turn) * long * (0.88 + hash(seed, salt) * 0.3)
    });
    out.push(
      inked(
        smooth(
          [arm(0.52, 7), { ...b, sharp: true } as Point, arm(-0.5, 8)],
          4
        ),
        hash(seed, 9),
        0.2
      )
    );
  }
  return out;
}

/** The line a map draws from a thing to its branch. */
export function branchPath(parent: Rect, child: Rect): [Point, Point, Point] {
  const a = center(parent);
  const b = center(child);
  const side =
    child.x > parent.x + parent.w ? 1 : child.x + child.w < parent.x ? -1 : 0;
  if (side) {
    const start = { x: a.x + (side * parent.w) / 2 + side * 4, y: a.y };
    const end = { x: b.x - (side * child.w) / 2 - side * 4, y: b.y };
    return [start, { x: lerp(start.x, end.x, 0.4), y: end.y }, end];
  }
  // Straight above or below: go around the left side, not through a list.
  const start = { x: parent.x - 4, y: a.y };
  const end = { x: child.x - 4, y: b.y };
  const out = Math.min(70, 26 + Math.abs(end.y - start.y) * 0.16);
  return [start, { x: Math.min(start.x, end.x) - out, y: lerp(start.y, end.y, 0.6) }, end];
}

export const branchStrokes = (
  parent: Rect,
  child: Rect,
  seed: string
): number[][] => arrowStrokes(branchPath(parent, child), seed, false, 2);

/** Every stroke of an item, in board coordinates. */
export function draw(item: Item, get: Lookup): Drawing {
  const strokes: InkStroke[] = [];
  const typed: Drawing['typed'] = [];
  const nib = nibFor(item);
  const add = (list: number[][], width = nib, ink = item.ink) =>
    list.forEach((pts, i) =>
      strokes.push({ pts, nib: width, ink, seed: hash(item.id, i + 40) })
    );

  if (item.kind === 'ink' && item.pts) {
    const pts = item.pts.slice();
    for (let i = 0; i < pts.length; i += 4) {
      pts[i]! += item.x;
      pts[i + 1]! += item.y;
    }
    add([pts]);
  } else if (item.kind === 'arrow') {
    add(arrowStrokes(arrowPath(item, get), item.id, item.head !== false, nib));
  } else if (item.kind === 'note' || item.kind === 'frame') {
    const shape = item.shape ?? 'none';
    if (item.kind === 'frame') add(boxStrokes(item, item.id));
    else if (shape === 'box') add(boxStrokes(item, item.id));
    else if (shape === 'oval') add(ovalStrokes(item, item.id));
    if (item.text) {
      const [px, py] =
        item.kind === 'frame' ? [4, -TYPE[item.size].line - 3] : PADDING[shape];
      const text = write(
        item.text,
        item.size,
        item.id,
        item.kind === 'frame' ? Math.max(120, item.w) : item.wrap
      );
      const ox =
        shape === 'none' || item.kind === 'frame'
          ? item.x + px
          : item.x + (item.w - text.laid.w) / 2;
      const oy = item.y + py;
      for (const s of text.strokes)
        for (let i = 0; i < s.length; i += 4) {
          s[i]! += ox;
          s[i + 1]! += oy;
        }
      text.strokes.forEach((pts, i) =>
        strokes.push({
          pts,
          nib: TYPE[item.size].nib,
          ink: item.ink,
          seed: hash(item.id, i + 90)
        })
      );
      for (const t of text.typed)
        typed.push({ ...t, x: t.x + ox, y: t.y + oy, ink: item.ink });
      if (item.struck) {
        const { line: tall, scale } = TYPE[item.size];
        text.laid.lines.forEach((row, r) => {
          if (!row.w) return;
          const y = oy + r * tall + 13 * scale;
          const j = (salt: number) => (hash(item.id, salt + r) - 0.5) * 7;
          add(
            [
              inked(
                line(
                  { x: ox - 5 + j(200), y: y + j(210) },
                  { x: ox + row.w + 5 + j(220), y: y + j(230) },
                  hash(item.id, 240 + r),
                  1.6
                ),
                hash(item.id, 250 + r),
                0.7
              )
            ],
            TYPE[item.size].nib * 1.15
          );
        });
      }
    }
  }
  if (item.rot && item.kind !== 'arrow') {
    const c = center(item);
    for (const s of strokes)
      for (let i = 0; i < s.pts.length; i += 4) {
        const p = rotate({ x: s.pts[i]!, y: s.pts[i + 1]! }, c, item.rot);
        s.pts[i] = p.x;
        s.pts[i + 1] = p.y;
      }
    for (const t of typed) Object.assign(t, rotate(t, c, item.rot));
  }
  return { strokes, typed };
}

/** Uneven, never repeating, from 0 to 1: where the board takes less ink. */
function noise(x: number): number {
  const i = Math.floor(x);
  const at = (n: number) => {
    const v = Math.sin(n * 127.1) * 43758.5453;
    return v - Math.floor(v);
  };
  const t = x - i;
  return lerp(at(i), at(i + 1), t * t * (3 - 2 * t));
}

/** How many streaks a marker line needs at this size on screen. */
const streaks = (px: number) => (px < 2.6 ? 1 : px < 5 ? 3 : px < 11 ? 5 : 7);

/**
 * Splits a stroke into streaks. `px` is the stroke's width on screen: small
 * strokes become 1 line, because nobody can see the streaks.
 */
export function streak(stroke: InkStroke, px: number): Streak {
  const { pts, nib, seed } = stroke;
  const n = pts.length / 4;
  const count = streaks(px);
  if (n === 1 || (n === 2 && dist2(pts) < 0.5)) {
    const x = pts[0]!;
    const y = pts[1]!;
    if (count === 1) return { width: nib * 0.9, lines: [[x, y, x + 0.01, y + 0.01]] };
    // A dot is a pile of short streaks, so it can be painted with the rest.
    const width = (nib / count) * 1.55;
    const reach = (nib - width) / 2;
    return {
      width,
      lines: Array.from({ length: count }, (_, k) => {
        const side = (k / (count - 1)) * 2 - 1;
        const half = Math.sqrt(1 - side * side * 0.8) * reach;
        return [x - half, y + side * reach, x + half, y + side * reach];
      })
    };
  }
  if (count === 1) {
    const all: number[] = [];
    const skip = px < 1 ? 3 : px < 1.7 ? 2 : 1;
    for (let i = 0; i < n; i += skip) all.push(pts[i * 4]!, pts[i * 4 + 1]!);
    if ((n - 1) % skip) all.push(pts[n * 4 - 4]!, pts[n * 4 - 3]!);
    return { width: nib * 0.9, lines: [all] };
  }
  const lines: number[][] = [];
  const half = (count - 1) / 2;
  const width = (nib / count) * 1.55;
  const reach = (nib - width) / 2;
  const nx = new Float32Array(n);
  const ny = new Float32Array(n);
  const along = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1) * 4;
    const b = Math.min(n - 1, i + 1) * 4;
    const dx = pts[b]! - pts[a]!;
    const dy = pts[b + 1]! - pts[a + 1]!;
    const l = Math.hypot(dx, dy) || 1;
    nx[i] = -dy / l;
    ny[i] = dx / l;
    if (i)
      along[i] =
        along[i - 1]! +
        Math.hypot(
          pts[i * 4]! - pts[i * 4 - 4]!,
          pts[i * 4 + 1]! - pts[i * 4 - 3]!
        );
  }
  for (let k = 0; k < count; k++) {
    const side = (k - half) / half;
    const outer = Math.abs(side);
    let current: number[] = [];
    const phase = seed * 60 + k * 17.3;
    for (let i = 0; i < n; i++) {
      const w = pts[i * 4 + 2]! / 100;
      const dry = pts[i * 4 + 3]! / 100;
      const s = along[i]!;
      const grain = 0.65 * noise(s / 19 + phase) + 0.35 * noise(s / 6 + phase * 3);
      // Outer streaks break first; only a very dry tip breaks the middle.
      const wet = grain > dry * (0.12 + outer * 0.85) + outer * 0.1;
      if (wet) {
        const off = side * reach * (0.62 + 0.38 * w);
        current.push(pts[i * 4]! + nx[i]! * off, pts[i * 4 + 1]! + ny[i]! * off);
      } else if (current.length) {
        if (current.length > 2) lines.push(current);
        current = [];
      }
    }
    if (current.length > 2) lines.push(current);
  }
  if (!lines.length) lines.push([pts[0]!, pts[1]!, pts[n * 4 - 4]!, pts[n * 4 - 3]!]);
  return { width, lines };
}

const dist2 = (pts: number[]) =>
  Math.hypot(pts[4]! - pts[0]!, pts[5]! - pts[1]!);

/** Turns raw pen samples into a stroke: thinner and drier where it was fast. */
export function strokeFrom(
  samples: { x: number; y: number; p: number; t: number }[],
  usesPressure: boolean
): number[] {
  const pts: number[] = [];
  let speed = 0;
  samples.forEach((s, i) => {
    if (i) {
      const before = samples[i - 1]!;
      const now = dist(s, before) / Math.max(1, s.t - before.t);
      speed = speed * 0.72 + now * 0.28;
    }
    const fast = Math.min(1, speed / 2.6);
    const w = usesPressure ? 45 + s.p * 65 : 100 - fast * 26;
    pts.push(
      round(s.x),
      round(s.y),
      Math.round(Math.min(100, w)),
      Math.round(fast * 78)
    );
  });
  return pts;
}

/** Makes an ink item's fields from board-coordinate points. */
export function inkFields(pts: number[]): Pick<Item, 'x' | 'y' | 'w' | 'h' | 'pts'> {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (let i = 0; i < pts.length; i += 4) {
    x1 = Math.min(x1, pts[i]!);
    y1 = Math.min(y1, pts[i + 1]!);
    x2 = Math.max(x2, pts[i]!);
    y2 = Math.max(y2, pts[i + 1]!);
  }
  return {
    x: round(x1),
    y: round(y1),
    w: round(x2 - x1),
    h: round(y2 - y1),
    pts: pts.map((v, i) =>
      i % 4 === 0 ? round(v - x1) : i % 4 === 1 ? round(v - y1) : v
    )
  };
}
