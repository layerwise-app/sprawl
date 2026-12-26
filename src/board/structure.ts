/**
 * Works out what belongs together on a board, using rules only:
 *
 * 1. Drawings that touch are 1 drawing. A drawing, magnet, or empty circle on
 *    or next to a note belongs to that note and moves with it.
 * 2. An arrow makes the thing it points at a branch of the thing it comes from.
 * 3. Things inside a frame belong to the frame.
 * 4. Things that sit close together form a group. The largest lettering in a
 *    group is its heading, and everything else goes to its nearest heading.
 *
 * A branch someone made by hand, in the outline or by dropping 1 thing on
 * another, always comes before these rules. Tidying and the outline both read
 * this structure, so a map and its outline can't disagree.
 */
import {
  boundsOf,
  center,
  contains,
  gapBetween,
  Grid,
  grow,
  overlaps,
  union
} from './geometry';
import type { Item, Point, Rect } from './types';

/** 1 thing on the board with the marks that travel with it. */
export type Unit = {
  id: string;
  item: Item;
  extras: Item[];
  /** Where it all is before tidying. */
  bounds: Rect;
  parent: Unit | null;
  children: Unit[];
  /** How it got its parent. */
  via: 'hand' | 'arrow' | 'frame' | 'near' | null;
};
export type Structure = {
  roots: Unit[];
  units: Map<string, Unit>;
  /** Which unit each item is part of. */
  owner: Map<string, Unit>;
  /** What each arrow's 2 ends touch, attached or just near. */
  ends: Map<string, [Unit | null, Unit | null]>;
};

const RANK = { s: 0, m: 1, l: 2, xl: 3 } as const;

/** An item as it was before tidying, so structure never shifts mid-glide. */
export function asMess(item: Item): Item {
  const mess = item.home?.mess;
  if (!mess) return item;
  if (item.kind === 'arrow')
    return {
      ...item,
      from: { ...item.from!, x: mess[0], y: mess[1] },
      to: { ...item.to!, x: mess[3], y: mess[4] },
      ...(item.bend === undefined ? {} : { bend: mess[2] })
    };
  return { ...item, x: mess[0], y: mess[1], rot: mess[2], w: mess[3], h: mess[4] };
}

const isEmptyShape = (item: Item) => item.kind === 'note' && !item.text;

export function structure(source: Item[]): Structure {
  const items = source.map(asMess);
  const bounds = new Map(items.map((item) => [item.id, boundsOf(item)]));
  const box = (item: Item) => bounds.get(item.id)!;
  const units = new Map<string, Unit>();
  const owner = new Map<string, Unit>();
  const ends: Structure['ends'] = new Map();
  const make = (item: Item, extras: Item[] = []): Unit => {
    const unit: Unit = {
      id: item.id,
      item,
      extras,
      bounds: union([item, ...extras].map(box))!,
      parent: null,
      children: [],
      via: null
    };
    units.set(item.id, unit);
    owner.set(item.id, unit);
    for (const extra of extras) owner.set(extra.id, unit);
    return unit;
  };
  const attach = (item: Item, unit: Unit) => {
    unit.extras.push(item);
    unit.bounds = union([unit.bounds, box(item)])!;
    owner.set(item.id, unit);
  };

  // Notes, photos, and frames stand on their own.
  const grid = new Grid<Unit>();
  for (const item of items)
    if (
      (item.kind === 'note' && !isEmptyShape(item)) ||
      item.kind === 'photo' ||
      item.kind === 'frame'
    ) {
      const unit = make(item);
      if (item.kind !== 'frame') grid.add(box(item), unit);
    }
  const frames = [...units.values()].filter((u) => u.item.kind === 'frame');

  const held = (item: Item) => Boolean(item.parent);
  const nearest = (r: Rect, reach: number): Unit | null => {
    let best: Unit | null = null;
    let bestScore = Infinity;
    const c = center(r);
    for (const unit of grid.near(grow(r, reach))) {
      const own = box(unit.item);
      const gap = gapBetween(r, own);
      if (gap > reach) continue;
      const o = center(own);
      const score = gap * 1000 + Math.hypot(o.x - c.x, o.y - c.y);
      if (score < bestScore) {
        best = unit;
        bestScore = score;
      }
    }
    return best;
  };

  // Strokes that touch are 1 drawing.
  const marks = items.filter((i) => i.kind === 'ink' || isEmptyShape(i));
  const inkGrid = new Grid<Item>();
  for (const mark of marks) inkGrid.add(grow(box(mark), 7), mark);
  const seen = new Set<string>();
  for (const first of marks) {
    if (seen.has(first.id)) continue;
    seen.add(first.id);
    const group = [first];
    if (!held(first))
      for (let i = 0; i < group.length; i++)
        for (const other of inkGrid.near(grow(box(group[i]!), 7)))
          if (
            !seen.has(other.id) &&
            !held(other) &&
            overlaps(grow(box(group[i]!), 7), grow(box(other), 7))
          ) {
            seen.add(other.id);
            group.push(other);
          }
    group.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
    const all = union(group.map(box))!;
    const host = group.some(held) ? null : nearest(all, 9);
    if (host) for (const mark of group) attach(mark, host);
    else {
      const named = group.find((m) => m.text) ?? group[0]!;
      const unit = make(
        named,
        group.filter((m) => m !== named)
      );
      grid.add(unit.bounds, unit);
    }
  }
  for (const item of items) {
    if (item.kind !== 'magnet') continue;
    const host = held(item) ? null : nearest(box(item), 60);
    if (host) attach(item, host);
    else make(item);
  }

  // Parents made by hand come first, then arrows. Never in a circle.
  const above = (unit: Unit, target: Unit) => {
    for (let u: Unit | null = target; u; u = u.parent) if (u === unit) return true;
    return false;
  };
  const adopt = (child: Unit, parent: Unit, via: Unit['via']) => {
    if (child.parent || child === parent || above(child, parent)) return false;
    child.parent = parent;
    child.via = via;
    return true;
  };
  const free = (unit: Unit) =>
    !unit.parent && (unit.item.parent === undefined || unit.item.parent === null);
  for (const unit of units.values())
    if (unit.item.parent) {
      const parent = owner.get(unit.item.parent);
      if (parent) adopt(unit, parent, 'hand');
    }
  const sorted = items
    .filter((i) => i.kind === 'arrow')
    .sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
  for (const arrow of sorted) {
    const end = (e: Item['from']): Unit | null => {
      if (!e) return null;
      const joined = e.id ? owner.get(e.id) : undefined;
      return joined ?? nearest({ x: e.x, y: e.y, w: 0, h: 0 }, 44);
    };
    const a = end(arrow.from);
    const b = end(arrow.to);
    ends.set(arrow.id, [a, b]);
    if (a && b && a !== b) {
      owner.set(arrow.id, a);
      if (free(b)) adopt(b, a, 'arrow');
    } else if (a || b) {
      const unit = (a ?? b)!;
      if (arrow.from?.id && arrow.to?.id) owner.set(arrow.id, unit);
      else attach(arrow, unit);
    } else make(arrow);
  }

  const rootOf = (unit: Unit) => {
    let u = unit;
    while (u.parent) u = u.parent;
    return u;
  };
  for (const unit of units.values()) {
    if (unit.item.kind === 'frame' || !free(unit)) continue;
    const c: Point = center(unit.bounds);
    const frame = frames.find((f) => contains(f.item, c));
    if (frame && rootOf(frame) !== unit) adopt(unit, frame, 'frame');
  }

  nearGroups([...units.values()].filter((u) => free(u) && u.item.kind !== 'frame'), adopt);

  const roots: Unit[] = [];
  for (const unit of units.values())
    (unit.parent ? unit.parent.children : roots).push(unit);
  inOrder(roots);
  for (const unit of units.values()) inOrder(unit.children);
  return { roots, units, owner, ends };
}

/**
 * Sorts things that share a parent. Hand-made order comes first; the rest is
 * read like a page: rows from the top, and left to right in a row. A row is
 * only things that sit side by side.
 */
function inOrder(list: Unit[]) {
  if (list.length < 2) return;
  const byId = (a: Unit, b: Unit) => (a.id < b.id ? -1 : 1);
  const middle = (u: Unit) => u.bounds.y + u.bounds.h / 2;
  const down = [...list].sort((a, b) => middle(a) - middle(b) || a.bounds.x - b.bounds.x || byId(a, b));
  const place = new Map<Unit, number>();
  const used = new Set<Unit>();
  for (let i = 0; i < down.length; i++) {
    const first = down[i]!;
    if (used.has(first)) continue;
    const row = [first];
    for (let j = i + 1; j < down.length; j++) {
      const next = down[j]!;
      if (middle(next) - middle(first) > first.bounds.h / 2) break;
      const beside = row.every(
        (u) =>
          next.bounds.x >= u.bounds.x + u.bounds.w - 4 || u.bounds.x >= next.bounds.x + next.bounds.w - 4
      );
      if (!used.has(next) && beside) row.push(next);
    }
    row.sort((a, b) => a.bounds.x - b.bounds.x || byId(a, b));
    for (const unit of row) {
      used.add(unit);
      place.set(unit, place.size);
    }
  }
  list.sort((a, b) => {
    const x = a.item.ord ?? null;
    const y = b.item.ord ?? null;
    if (x !== null && y !== null) return x - y || byId(a, b);
    if (x !== null || y !== null) return x !== null ? -1 : 1;
    return place.get(a)! - place.get(b)!;
  });
}

function nearGroups(
  loose: Unit[],
  adopt: (child: Unit, parent: Unit, via: 'near') => boolean
) {
  if (loose.length < 2) return;
  const grid = new Grid<Unit>();
  for (const unit of loose) grid.add(unit.bounds, unit);
  // How far apart things usually sit on this board sets what "close" means.
  const gaps: number[] = [];
  for (const unit of loose) {
    let best = 200;
    for (const other of grid.near(grow(unit.bounds, 200)))
      if (other !== unit)
        best = Math.min(best, gapBetween(unit.bounds, other.bounds));
    gaps.push(best);
  }
  const usual = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)]!;
  const reach = Math.min(64, Math.max(20, usual * 1.7));
  const seen = new Set<Unit>();
  for (const first of loose) {
    if (seen.has(first)) continue;
    seen.add(first);
    const group = [first];
    for (let i = 0; i < group.length; i++)
      for (const other of grid.near(grow(group[i]!.bounds, reach)))
        if (
          !seen.has(other) &&
          gapBetween(group[i]!.bounds, other.bounds) <= reach
        ) {
          seen.add(other);
          group.push(other);
        }
    if (group.length < 2) continue;
    const rank = (u: Unit) =>
      u.item.kind === 'note'
        ? RANK[u.item.size] * 10 + (u.item.shape && u.item.shape !== 'none' ? 2 : 0)
        : -5;
    const top = Math.max(...group.map(rank));
    const usualRank = group.map(rank).sort((a, b) => a - b)[
      Math.floor(group.length / 2)
    ]!;
    let heads = group.filter((u) => rank(u) === top);
    if (top - usualRank < 2 || heads.length > Math.max(1, group.length / 3))
      heads = [
        [...heads].sort(
          (a, b) =>
            a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x || (a.id < b.id ? -1 : 1)
        )[0]!
      ];
    // A title over several headings: they keep their own lists.
    const under =
      top >= 30 && usualRank < 20
        ? group.filter((u) => !heads.includes(u) && rank(u) >= 20)
        : [];
    const nearestOf = (unit: Unit, list: Unit[]) => {
      let best = list[0]!;
      let gap = Infinity;
      for (const head of list) {
        const g = gapBetween(unit.bounds, head.bounds);
        if (g < gap) {
          gap = g;
          best = head;
        }
      }
      return best;
    };
    const all = [...heads, ...under];
    for (const unit of group)
      if (!heads.includes(unit))
        adopt(unit, nearestOf(unit, under.includes(unit) ? heads : all), 'near');
  }
}

export function walk(
  units: Unit[],
  visit: (unit: Unit, depth: number, siblings: Unit[], index: number) => void,
  depth = 0
) {
  units.forEach((unit, index) => {
    visit(unit, depth, units, index);
    walk(unit.children, visit, depth + 1);
  });
}
