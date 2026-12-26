import { describe, expect, it } from 'vitest';
import { boundsOf, overlaps, union } from '~/board/geometry';
import { structure } from '~/board/structure';
import { applyTidy, planTidy, settleAt, whenOf } from '~/board/tidy';
import type { Item, TidyKind } from '~/board/types';
import { collisions, docOf, mess, note } from './helpers';

const KINDS: TidyKind[] = ['map', 'columns', 'timeline'];

/** The same units, measured where things are now instead of in the mess. */
function unitsNow(items: Item[]) {
  const s = structure(items);
  const at = new Map(items.map((i) => [i.id, boundsOf(i)]));
  for (const unit of s.units.values())
    unit.bounds = union([unit.item, ...unit.extras].map((i) => at.get(i.id)!))!;
  return s;
}

describe('tidy', () => {
  for (const kind of KINDS)
    it(`never overlaps things: ${kind}`, () => {
      for (let seed = 1; seed <= 40; seed++) {
        const doc = docOf(mess(seed / 41, 30 + seed * 2));
        applyTidy(doc, planTidy(doc.live(), kind));
        expect(collisions(unitsNow(doc.live())), `seed ${seed}`).toEqual([]);
      }
    });

  it('never drops or adds a thing', () => {
    for (const kind of KINDS)
      for (let seed = 1; seed <= 20; seed++) {
        const items = mess(seed / 21);
        const doc = docOf(items);
        const plan = planTidy(doc.live(), kind);
        expect(plan.homes.size).toBe(items.length);
        applyTidy(doc, plan);
        expect(doc.live().map((i) => i.id).sort()).toEqual(items.map((i) => i.id).sort());
        for (const item of doc.live())
          for (const n of [item.x, item.y, item.w, item.h]) expect(Number.isFinite(n)).toBe(true);
      }
  });

  it('returns exactly to the mess, from any point and after any layout', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const items = mess(seed / 21);
      const before = JSON.stringify(docOf(items).live());
      const doc = docOf(items);
      applyTidy(doc, planTidy(doc.live(), 'map'));
      settleAt(doc, 0.37);
      applyTidy(doc, planTidy(doc.live(), 'timeline'));
      settleAt(doc, 0.8);
      applyTidy(doc, planTidy(doc.live(), 'columns'));
      settleAt(doc, 0);
      const after = doc.live().map(({ home: _home, ...item }) => item);
      expect(JSON.stringify(after)).toBe(before);
    }
  });

  it('undoes in 1 step', () => {
    const items = mess(0.5);
    const doc = docOf(items);
    applyTidy(doc, planTidy(doc.live(), 'map'));
    doc.undo();
    for (const item of items) expect(doc.get(item.id)).toMatchObject({ x: item.x, y: item.y, rot: item.rot });
  });

  it('tidies a part without covering the rest', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const all = mess(seed / 13, 80).filter((i) => i.kind !== 'frame');
      const part = all.filter((i) => i.x < 700 && i.kind !== 'arrow');
      const rest = all.filter((i) => !part.includes(i) && i.kind !== 'arrow');
      const doc = docOf(part);
      applyTidy(doc, planTidy(doc.live(), 'columns', rest));
      const area = union(doc.live().map(boundsOf))!;
      for (const other of rest) expect(overlaps(area, boundsOf(other))).toBe(false);
    }
  });

  it('keeps close things and joined things together', () => {
    const items = [
      note('a', 0, 0, 'Truck', { size: 'l' }),
      note('a1', 0, 60, 'rent it'),
      note('a2', 0, 100, 'or borrow'),
      note('b', 900, 0, 'School', { size: 'l' }),
      note('b1', 900, 60, 'call them'),
      note('far', 500, 700, 'dog?'),
      { ...note('x', 0, 0, ''), kind: 'arrow' as const, from: { x: 0, y: 0, id: 'b' }, to: { x: 0, y: 0, id: 'far' } }
    ];
    const s = structure(items);
    expect(s.units.get('a1')!.parent!.id).toBe('a');
    expect(s.units.get('a2')!.parent!.id).toBe('a');
    expect(s.units.get('b1')!.parent!.id).toBe('b');
    expect(s.units.get('far')!.parent!.id).toBe('b');
  });

  it('puts dates in order, across a new year', () => {
    expect(whenOf('Truck comes June 3')!.at).toBeLessThan(whenOf('Party June 21')!.at);
    expect(whenOf('you may go')).toBeNull();
    expect(whenOf('Martin’s job, decent pay, starts July 6')).toEqual(whenOf('July 6'));
    const items = ['Jan 8 keys', 'Nov 30 list the house', 'Feb 2 first day', 'Dec 12 goodbye'].map((t, i) => note(`n${i}`, i * 400, i * 300, t));
    const plan = planTidy(items, 'timeline');
    const order = [...plan.homes].sort((a, b) => a[1].tidy[0] - b[1].tidy[0]).map(([id]) => id);
    expect(order).toEqual(['n1', 'n3', 'n0', 'n2']);
  });

  it('stays quick with 2,000 things', () => {
    const items = mess(0.3, 2400);
    const start = performance.now();
    planTidy(items, 'map');
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
