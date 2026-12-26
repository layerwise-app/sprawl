import { Doc } from '~/board/doc';
import { metaItem } from '~/board/file';
import { random } from '~/board/geometry';
import { fitNote, inkFields } from '~/board/ink';
import type { Item, Rect, Size } from '~/board/types';
import type { Structure } from '~/board/structure';

const WORDS =
  'boxes lake rent snow truck school lamp rope bread river maybe not again call Ana before May 14 week 3 the old plan costs more than we said'.split(
    ' '
  );

export function note(id: string, x: number, y: number, text: string, extra: Partial<Item> = {}): Item {
  const item: Item = { id, kind: 'note', x, y, w: 0, h: 0, rot: 0, z: 1, ink: 'black', size: 'm', text, shape: 'none', ...extra };
  fitNote(item);
  return item;
}

/** A believable mess: notes, drawings, photos, frames, magnets, and arrows. */
export function mess(seed: number, count = 70): Item[] {
  const rnd = random(seed);
  const pick = <T>(list: T[]) => list[Math.floor(rnd() * list.length)]!;
  const items: Item[] = [];
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const id = `i${i}`;
    const x = Math.round(rnd() * 1900);
    const y = Math.round(rnd() * 1300);
    const r = rnd();
    const base = { id, x, y, w: 0, h: 0, rot: rnd() < 0.4 ? (rnd() - 0.5) * 12 : 0, z: i, ink: pick(['black', 'blue', 'red', 'green'] as const), size: 'm' as Size, text: '' };
    if (r < 0.62) {
      const text = Array.from({ length: 1 + Math.floor(rnd() * 7) }, () => pick(WORDS)).join(' ');
      items.push(note(id, x, y, text, { ...base, text, size: pick(['s', 'm', 'm', 'm', 'l'] as const), shape: pick(['none', 'none', 'box', 'oval'] as const) }));
      ids.push(id);
    } else if (r < 0.76) {
      const pts: number[] = [];
      let px = x;
      let py = y;
      for (let k = 0; k < 20; k++) {
        pts.push(px, py, 90, 20);
        px += (rnd() - 0.4) * 12;
        py += (rnd() - 0.5) * 12;
      }
      items.push({ ...base, kind: 'ink', rot: 0, ...inkFields(pts) });
    } else if (r < 0.8) {
      items.push({ ...base, kind: 'photo', src: '/photos/blue-water.webp', w: 180, h: 120 });
      ids.push(id);
    } else if (r < 0.83) items.push({ ...base, kind: 'magnet', w: 30, h: 30, stop: i });
    else if (r < 0.85) items.push({ ...base, kind: 'frame', rot: 0, w: 380, h: 260, text: 'Frame' });
    else if (ids.length > 2) {
      const loose = rnd() < 0.2;
      items.push({ ...base, kind: 'arrow', rot: 0, from: { x, y, id: pick(ids) }, to: loose ? { x: x + 90, y: y + 40 } : { x: 0, y: 0, id: pick(ids) } });
    }
  }
  return items;
}

export const docOf = (items: Item[], me = 'me') => new Doc(me, [metaItem('Test'), ...items]);

/** Every pair of different units whose boxes touch, except a frame's things. */
export function collisions(s: Structure): string[] {
  const units = [...s.units.values()];
  const out: string[] = [];
  const inside = (r: Rect, q: Rect) => q.x >= r.x && q.y >= r.y && q.x + q.w <= r.x + r.w + 1 && q.y + q.h <= r.y + r.h + 1;
  for (let i = 0; i < units.length; i++)
    for (let j = i + 1; j < units.length; j++) {
      const a = units[i]!;
      const b = units[j]!;
      const p = a.bounds;
      const q = b.bounds;
      if (p.x + 0.5 < q.x + q.w && q.x + 0.5 < p.x + p.w && p.y + 0.5 < q.y + q.h && q.y + 0.5 < p.y + p.h) {
        if (a.item.kind === 'frame' && inside(p, q)) continue;
        if (b.item.kind === 'frame' && inside(q, p)) continue;
        out.push(`${a.id}(${a.item.kind}) and ${b.id}(${b.item.kind})`);
      }
    }
  return out;
}
