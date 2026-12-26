import { describe, expect, it } from 'vitest';
import { random } from '~/board/geometry';
import { straighten } from '~/board/straighten';

const shaky = (points: [number, number][], seed: number, by = 2.5) => {
  const rnd = random(seed);
  const out: { x: number; y: number }[] = [];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i - 1]!;
    const [x2, y2] = points[i]!;
    const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 6);
    for (let k = 0; k < n; k++)
      out.push({ x: x1 + ((x2 - x1) * k) / n + (rnd() - 0.5) * by, y: y1 + ((y2 - y1) * k) / n + (rnd() - 0.5) * by });
  }
  return out;
};
const circle = (rx: number, ry: number, turn: number, over: number): [number, number][] =>
  Array.from({ length: 41 }, (_, i) => {
    const a = turn + (i / 40) * Math.PI * 2 * over;
    return [300 + Math.cos(a) * rx * (1 + i * 0.001), 300 + Math.sin(a) * ry];
  });

describe('resting the pen', () => {
  it('straightens lines, circles, boxes, and arrows', () => {
    for (let i = 1; i <= 25; i++) {
      const s = i / 26;
      expect(straighten(shaky([[0, 0], [200 + i * 5, 40 - i * 4]], s))?.kind).toBe('line');
      expect(straighten(shaky(circle(60 + i * 3, 50 + i, s * 6, 0.97 + s * 0.1), s))?.kind).toBe('oval');
      expect(straighten(shaky([[0, 0], [180 + i, 4], [178 + i, 110], [-3, 112], [2, -4]], s))?.kind).toBe('box');
      const head: [number, number][] = [[0, 0], [200, 60], [172, 72], [200, 60], [180, 36]];
      const arrow = straighten(shaky(head, s, 1.6));
      expect(arrow?.kind).toBe('arrow');
      if (arrow && 'to' in arrow) expect(Math.hypot(arrow.to.x - 200, arrow.to.y - 60)).toBeLessThan(8);
    }
  });
  it('leaves writing and scribbles alone', () => {
    const wave = Array.from({ length: 60 }, (_, i): [number, number] => [i * 6, 100 + Math.sin(i / 3) * 40]);
    expect(straighten(shaky(wave, 0.4))).toBeNull();
    const zigzag: [number, number][] = [[0, 0], [60, 90], [90, 0], [130, 95], [170, 5], [210, 90]];
    expect(straighten(shaky(zigzag, 0.4))).toBeNull();
    expect(straighten([{ x: 1, y: 1 }, { x: 2, y: 2 }])).toBeNull();
  });
});
