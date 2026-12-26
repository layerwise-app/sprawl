/** Turns a rough circle, box, line, or arrow into a clean one. */
import { dist, distanceToSegment, union } from './geometry';
import type { Point, Rect } from './types';

export type Straight =
  | { kind: 'line' | 'arrow'; from: Point; to: Point }
  | { kind: 'box' | 'oval'; rect: Rect };

function resample(points: Point[], count: number): Point[] {
  let length = 0;
  for (let i = 1; i < points.length; i++)
    length += dist(points[i - 1]!, points[i]!);
  if (!length) return [points[0]!];
  const step = length / (count - 1);
  const out = [points[0]!];
  let carry = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const d = dist(a, b);
    let at = step - carry;
    while (at <= d && out.length < count) {
      const t = at / d;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      at += step;
    }
    carry = d - (at - step);
  }
  while (out.length < count) out.push(points[points.length - 1]!);
  return out;
}

const bow = (points: Point[], a: Point, b: Point) =>
  Math.max(0, ...points.map((p) => distanceToSegment(p, a, b)));

export function straighten(raw: Point[]): Straight | null {
  if (raw.length < 4) return null;
  const p = resample(raw, 64);
  const r = union(p.map(({ x, y }) => ({ x, y, w: 0, h: 0 })))!;
  const size = Math.hypot(r.w, r.h);
  if (size < 24) return null;
  const first = p[0]!;
  const last = p[p.length - 1]!;

  // A line barely leaves the straight path between its ends.
  const length = dist(first, last);
  if (length > size * 0.85 && bow(p, first, last) < Math.max(5, length * 0.075))
    return { kind: 'line', from: first, to: last };

  // A closed shape comes back to where it began.
  const path = p.reduce((n, q, i) => (i ? n + dist(p[i - 1]!, q) : 0), 0);
  let close = Infinity;
  for (let i = 48; i < 64; i++) close = Math.min(close, dist(first, p[i]!));
  if (close < size * 0.2 && path > size * 1.9 && Math.min(r.w, r.h) > size * 0.16) {
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    let round = 0;
    let square = 0;
    let corners = 0;
    for (const { x, y } of p) {
      const nx = (x - cx) / (r.w / 2);
      const ny = (y - cy) / (r.h / 2);
      const radius = Math.hypot(nx, ny);
      round += Math.abs(radius - 1);
      square += 1 - Math.max(Math.abs(nx), Math.abs(ny));
      if (radius > 1.22) corners++;
    }
    round /= p.length;
    square /= p.length;
    if (Math.min(round, square) > 0.2) return null;
    return corners >= 5 && square < round * 1.1
      ? { kind: 'box', rect: r }
      : round < 0.16
        ? { kind: 'oval', rect: r }
        : null;
  }

  // An arrow is a line that turns back at the tip for its head.
  let tip = 0;
  for (let i = 1; i < p.length; i++)
    if (dist(first, p[i]!) > dist(first, p[tip]!)) tip = i;
  // A 1-stroke head may pass the tip twice; the shaft ends at the first pass.
  const reach = dist(first, p[tip]!);
  const shaftEnd = p.findIndex((q) => dist(first, q) > reach * 0.94);
  const shaft = p.slice(0, Math.max(shaftEnd, 2));
  const head = p.slice(Math.max(shaftEnd, 2));
  if (reach < 30 || head.length < 4 || head.length > 34) return null;
  const end = p[tip]!;
  if (bow(shaft, first, end) > Math.max(7, reach * 0.11)) return null;
  const far = Math.max(...head.map((q) => dist(q, end)));
  const back = Math.max(...head.map((q) => reach - dist(first, q)));
  if (far < 7 || far > reach * 0.6 || back < 4) return null;
  return { kind: 'arrow', from: first, to: end };
}
