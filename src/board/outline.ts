/**
 * The outline is not a copy of the board: it is the board's structure, read as
 * a list. These functions change the board the way someone writing in the
 * outline, or dropping a branch on the board, expects.
 */
import type { Doc } from './doc';
import { boundsOf, center, gapBetween, grow, overlaps, round, union } from './geometry';
import { fitNote } from './ink';
import { structure, walk, type Structure, type Unit } from './structure';
import { fieldsAt, homeAfterMove, placeOf } from './tidy';
import type { Item, Rect } from './types';

export type Row = {
  id: string;
  depth: number;
  text: string;
  unit: Unit;
  parent: string;
  index: number;
};

export function describe(unit: Unit): string {
  const { item, extras } = unit;
  if (item.kind === 'photo') return item.text ? `Photo: ${item.text}` : 'Photo';
  if (item.kind === 'frame') return item.text || 'Frame without a name';
  if (item.kind === 'magnet') return `Magnet ${item.stop ?? ''}`.trim();
  if (item.kind === 'arrow') return 'Loose arrow';
  if (item.text) return item.kind === 'ink' ? `Drawing: ${item.text}` : item.text;
  if (item.kind === 'note') return item.shape === 'oval' ? 'Empty circle' : 'Empty box';
  const n = 1 + extras.filter((e) => e.kind === 'ink').length;
  return `Drawing in ${item.ink}, ${n} ${n === 1 ? 'stroke' : 'strokes'}`;
}

export function rowsOf(s: Structure): Row[] {
  const rows: Row[] = [];
  walk(s.roots, (unit, depth, _siblings, index) =>
    rows.push({
      id: unit.id,
      depth,
      text: describe(unit),
      unit,
      parent: unit.parent?.id ?? '',
      index
    })
  );
  return rows;
}

/** The outline as plain text, with 1 tab for each level. */
export function outlineText(s: Structure): string {
  return rowsOf(s)
    .map(
      ({ depth, text, unit }) =>
        `${'\t'.repeat(depth)}- ${text.replaceAll('\n', `\n${'\t'.repeat(depth)}  `)}${unit.item.struck ? ' (crossed out)' : ''}`
    )
    .join('\n');
}

export type Branch = { text: string; children: Branch[] };

/** Reads an indented list. Returns null when the text isn't one. */
export function parseList(text: string): Branch[] | null {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => line.trim());
  if (lines.length < 2) return null;
  const root: Branch[] = [];
  const open: { indent: number; children: Branch[] }[] = [
    { indent: -1, children: root }
  ];
  let bullets = 0;
  let nested = 0;
  for (const line of lines) {
    const [, space = '', bullet, rest = ''] =
      /^([\t ]*)([-*•+–]\s+|\d{1,3}[.)]\s+)?(.*)$/.exec(line)!;
    const indent = [...space].reduce((n, c) => n + (c === '\t' ? 4 : 1), 0);
    if (bullet) bullets++;
    while (open[open.length - 1]!.indent >= indent) open.pop();
    if (open.length > 1) nested++;
    const item: Branch = { text: rest.trim(), children: [] };
    open[open.length - 1]!.children.push(item);
    open.push({ indent, children: item.children });
  }
  return nested || bullets === lines.length ? root : null;
}

const structureOf = (doc: Doc) => structure(doc.live());

/** Puts `id` at `index` under `parent` and keeps everyone else in order. */
function putInOrder(
  doc: Doc,
  siblings: Unit[],
  parent: string,
  id: string,
  index: number,
  extra: Partial<Item> = {}
) {
  const others = siblings.filter((u) => u.id !== id);
  const settled = others.every(
    ({ item }, i) =>
      item.parent === parent &&
      typeof item.ord === 'number' &&
      (i === 0 || item.ord > others[i - 1]!.item.ord!)
  );
  const before = others[index - 1]?.item.ord;
  const after = others[index]?.item.ord;
  let ord = 0;
  if (settled) {
    if (typeof before === 'number' && typeof after === 'number')
      ord = (before + after) / 2;
    else if (typeof before === 'number') ord = before + 1024;
    else if (typeof after === 'number') ord = after - 1024;
  }
  if (!settled || ord === before || ord === after) {
    others.forEach((u, i) =>
      doc.set(u.id, { parent, ord: (i < index ? i : i + 1) * 1024 })
    );
    ord = index * 1024;
  }
  doc.set(id, { parent, ord, ...extra });
}

const listFor = (s: Structure, parent: string) =>
  parent ? s.units.get(parent)!.children : s.roots;

const subtree = (unit: Unit): Unit[] => {
  const out: Unit[] = [];
  walk([unit], (u) => out.push(u));
  return out;
};

/** Everything that travels when a branch moves. */
export const branchIds = (unit: Unit): string[] =>
  subtree(unit).flatMap((u) => [u.id, ...u.extras.map((e) => e.id)]);

function noteAt(doc: Doc, text: string, like: Item | undefined, at: { x: number; y: number }, extra: Partial<Item>): string {
  const size = like ? (like.size === 'xl' ? 'l' : like.size) : 'm';
  return doc.add({
    kind: 'note',
    text,
    ink: like?.kind === 'note' ? like.ink : 'black',
    size,
    shape: 'none',
    x: round(at.x),
    y: round(at.y),
    ...extra
  });
}

/** The nearest open spot at or below a place. */
function openSpot(doc: Doc, r: Rect, skip: Set<string>): { x: number; y: number } {
  const others = doc
    .live()
    .filter((i) => i.kind !== 'arrow' && !skip.has(i.id))
    .map(boundsOf);
  const spot = { ...r };
  for (let i = 0; i < 400; i++) {
    const hit = others.find((o) => overlaps(grow(spot, 6), o));
    if (!hit) break;
    spot.y = hit.y + hit.h + 8;
  }
  return spot;
}

function addBranchSteps(
  doc: Doc,
  parent: string,
  index: number,
  text = ''
): string {
  let id = '';
  doc.change(() => {
    const s = structureOf(doc);
    const up = parent ? s.units.get(parent)! : null;
    const siblings = listFor(s, parent);
    const beside = siblings[Math.max(0, index - 1)] ?? siblings[0];
    let at: Rect;
    if (up && !siblings.length)
      at = {
        x: up.item.x + up.item.w + 60,
        y: center(up.item).y - 14,
        w: 120,
        h: 30
      };
    else if (beside && index > 0) {
      const low = subtree(beside)
        .map((u) => boundsOf(u.item))
        .reduce((n, r) => Math.max(n, r.y + r.h), 0 - Infinity);
      at = { x: beside.item.x, y: low + 14, w: 120, h: 30 };
    } else if (beside)
      at = { x: beside.item.x, y: beside.item.y - 44, w: 120, h: 30 };
    else at = { x: 0, y: 0, w: 120, h: 30 };
    const spot = openSpot(doc, at, new Set());
    const like = (
      beside?.item.kind === 'note' ? beside : (siblings.find((u) => u.item.kind === 'note') ?? up)
    )?.item;
    // A plain list stays a plain list; a map gets a line to its new branch.
    const link = Boolean(parent) && (!siblings.length || siblings.some((u) => u.item.link));
    id = noteAt(doc, text, like, spot, {
      parent,
      ord: 0,
      link
    });
    putInOrder(doc, siblings, parent, id, index, { link });
    // The first branch turns a lone note into a map that arranges itself.
    if (up && !up.parent && !up.children.length && up.item.kind === 'note')
      doc.set(up.id, { auto: true });
  });
  arrange(doc, id);
  return id;
}

function moveBranchSteps(
  doc: Doc,
  id: string,
  parent: string,
  index: number,
  near = true
): boolean {
  const s = structureOf(doc);
  const unit = s.units.get(id);
  const up = parent ? s.units.get(parent) : null;
  if (!unit || (parent && !up)) return false;
  for (let u = up ?? null; u; u = u.parent) if (u === unit) return false;
  const changed = (unit.parent?.id ?? '') !== parent;
  doc.change(() => {
    // Leaving a self-arranging map: its old map closes the gap.
    putInOrder(
      doc,
      listFor(s, parent),
      parent,
      id,
      index,
      changed
        ? { link: Boolean(parent), ...(parent ? { auto: false } : {}) }
        : {}
    );
    if (changed && near && up && !rootOf(up).item.auto) {
      const last = up.children.filter((c) => c !== unit).pop();
      const r = boundsOf(unit.item);
      const at = last
        ? { ...r, x: last.item.x, y: last.item.y + last.item.h + 14 }
        : { ...r, x: up.item.x + up.item.w + 60, y: up.item.y };
      if (gapBetween(r, boundsOf(up.item)) > 260)
        shift(doc, unit, openSpot(doc, at, new Set(branchIds(unit))));
    }
  });
  const oldRoot = rootOf(unit);
  if (oldRoot !== unit) arrange(doc, oldRoot.id);
  arrange(doc, id);
  return true;
}

function shift(doc: Doc, unit: Unit, to: { x: number; y: number }) {
  const dx = to.x - unit.item.x;
  const dy = to.y - unit.item.y;
  const t = doc.meta?.tidy?.t ?? 1;
  for (const id of branchIds(unit)) {
    const item = doc.get(id);
    if (!item) continue;
    const p = placeOf(item);
    const next =
      item.kind === 'arrow'
        ? ([p[0] + dx, p[1] + dy, p[2], p[3] + dx, p[4] + dy] as typeof p)
        : ([round(p[0] + dx), round(p[1] + dy), p[2], p[3], p[4]] as typeof p);
    doc.set(id, { ...fieldsAt(item, next), ...homeAfterMove(item, next, t) });
  }
}

const rootOf = (unit: Unit): Unit => {
  let u = unit;
  while (u.parent) u = u.parent;
  return u;
};

function indentSteps(doc: Doc, id: string): boolean {
  const s = structureOf(doc);
  const unit = s.units.get(id);
  if (!unit) return false;
  const siblings = unit.parent?.children ?? s.roots;
  const before = siblings[siblings.indexOf(unit) - 1];
  if (!before) return false;
  if (!before.parent && !before.children.length && before.item.kind === 'note')
    doc.set(before.id, { auto: true });
  return moveBranchSteps(doc, id, before.id, before.children.length);
}

function outdentSteps(doc: Doc, id: string): boolean {
  const s = structureOf(doc);
  const unit = s.units.get(id);
  if (!unit?.parent) return false;
  const up = unit.parent;
  const list = up.parent?.children ?? s.roots;
  return moveBranchSteps(doc, id, up.parent?.id ?? '', list.indexOf(up) + 1);
}

export function shiftOrder(doc: Doc, id: string, by: -1 | 1): boolean {
  const s = structureOf(doc);
  const unit = s.units.get(id);
  if (!unit) return false;
  const siblings = unit.parent?.children ?? s.roots;
  const to = siblings.indexOf(unit) + by;
  if (to < 0 || to >= siblings.length) return false;
  return moveBranchSteps(doc, id, unit.parent?.id ?? '', to);
}

function removeLineSteps(doc: Doc, id: string): void {
  const s = structureOf(doc);
  const unit = s.units.get(id);
  if (!unit) return;
  const parent = unit.parent?.id ?? '';
  doc.change(() => {
    if (unit.children.length) {
      const list = unit.parent?.children ?? s.roots;
      const next = list.flatMap((u) => (u === unit ? unit.children : [u]));
      next.forEach((u, i) =>
        doc.set(u.id, {
          parent,
          ord: i * 1024,
          ...(unit.children.includes(u) ? { link: Boolean(parent) } : {})
        })
      );
    }
    doc.wipe([id, ...unit.extras.map((e) => e.id)]);
  });
  if (parent) arrange(doc, parent);
}

/**
 * After a branch was moved by hand on the board, puts the outline in the order
 * people now see: top to bottom.
 */
function followBoardSteps(doc: Doc, ids: string[]) {
  const s = structureOf(doc);
  for (const id of ids) {
    const unit = s.units.get(id);
    if (!unit?.parent) continue;
    if (typeof unit.item.ord !== 'number' && !unit.item.home) continue;
    const siblings = unit.parent.children;
    const y = center(doc.get(id)!).y;
    const others = siblings.filter((u) => u !== unit);
    const side = (u: Unit) =>
      center(doc.get(u.id)!).x < center(doc.get(unit.parent!.id)!).x;
    const mine = side(unit);
    let index = others.findIndex(
      (u) => side(u) === mine && center(doc.get(u.id)!).y > y
    );
    if (index < 0) {
      index = others.length;
      for (let i = others.length - 1; i >= 0; i--)
        if (side(others[i]!) === mine) {
          index = i + 1;
          break;
        }
    }
    if (index !== siblings.indexOf(unit))
      doc.change(() =>
        putInOrder(doc, siblings, unit.parent!.id, unit.id, index)
      );
    arrange(doc, id);
  }
}

const GAP_X = 58;
const GAP_Y = 12;

/** Lays out a self-arranging map around its first thing, which stays put. */
export function arrange(doc: Doc, id: string) {
  const s = structureOf(doc);
  const start = s.units.get(id);
  if (!start) return;
  const root = rootOf(start);
  if (!root.item.auto) return;
  const tall = (unit: Unit): number => {
    const own = Math.max(doc.get(unit.id)!.h, unit.bounds.h);
    const kids = unit.children.reduce((n, c) => n + tall(c) + GAP_Y, -GAP_Y);
    return Math.max(own, kids);
  };
  doc.change(() => {
    const put = (unit: Unit, x: number, y: number) => {
      const item = doc.get(unit.id)!;
      const h = tall(unit);
      if (unit !== root) {
        const at = { x: round(x), y: round(y + (h - item.h) / 2) };
        if (at.x !== item.x || at.y !== item.y) {
          const dx = at.x - item.x;
          const dy = at.y - item.y;
          doc.set(unit.id, { ...at, rot: 0 });
          for (const extra of unit.extras) {
            const p = placeOf(extra);
            p[0] += dx;
            p[1] += dy;
            if (extra.kind === 'arrow') {
              p[3] += dx;
              p[4] += dy;
            }
            doc.set(extra.id, fieldsAt(extra, p));
          }
        }
      }
      const kids = unit.children.reduce((n, c) => n + tall(c) + GAP_Y, -GAP_Y);
      let cy = y + (h - kids) / 2;
      for (const child of unit.children) {
        put(child, x + item.w + GAP_X, cy);
        cy += tall(child) + GAP_Y;
      }
    };
    const item = root.item;
    put(root, item.x, item.y + item.h / 2 - tall(root) / 2);
  });
}

function plantListSteps(
  doc: Doc,
  list: Branch[],
  at: { x: number; y: number }
): string[] {
  const made: string[] = [];
  let y = at.y;
  doc.change(() => {
    const base = doc.now();
    const plant = (branch: Branch, parent: string, i: number, depth: number, x: number) => {
      const probe = {
        id: 'x',
        kind: 'note',
        text: branch.text,
        size: depth ? 'm' : 'l'
      } as Item;
      fitNote(probe);
      const id = doc.add({
        kind: 'note',
        text: branch.text,
        size: depth ? 'm' : 'l',
        shape: depth ? 'none' : list.length === 1 || branch.children.length ? 'box' : 'none',
        x: round(x),
        y: round(y),
        parent,
        ord: parent ? i * 1024 : base + i * 1024,
        link: Boolean(parent),
        ...(!parent && branch.children.length ? { auto: true } : {})
      });
      made.push(id);
      if (!branch.children.length) y += probe.h + GAP_Y;
      branch.children.forEach((child, n) =>
        plant(child, id, n, depth + 1, x + probe.w + GAP_X)
      );
      if (!depth) y += 40;
    };
    list.forEach((branch, i) => plant(branch, '', i, 0, at.x));
  });
  // The first thing sits in the middle of its branches.
  for (const id of made) {
    const item = doc.get(id)!;
    if (item.parent !== '' || !item.auto) continue;
    const all = branchIds(structureOf(doc).units.get(id)!).map((b) => doc.get(b)!);
    const top = Math.min(...all.map((i) => i.y));
    const low = Math.max(...all.map((i) => i.y + i.h));
    doc.set(id, { y: round((top + low - item.h) / 2) });
    arrange(doc, id);
  }
  // Move it all below anything it landed on.
  const own = new Set(made);
  const others = doc
    .live()
    .filter((i) => !own.has(i.id) && i.kind !== 'arrow')
    .map(boundsOf);
  const all = union(made.map((id) => boundsOf(doc.get(id)!)));
  if (all) {
    const spot = { ...all };
    for (let i = 0; i < others.length + 1; i++) {
      const hit = others.find((o) => overlaps(grow(spot, 16), o));
      if (!hit) break;
      spot.y = hit.y + hit.h + 20;
    }
    if (spot.y !== all.y)
      doc.change(() => {
        for (const id of made) doc.set(id, { y: round(doc.get(id)!.y + spot.y - all.y) });
      });
  }
  return made;
}

/** Makes everything a function does 1 undo step. */
const asOneStep =
  <A extends unknown[], R>(work: (doc: Doc, ...rest: A) => R) =>
  (doc: Doc, ...rest: A): R =>
    doc.group(() => work(doc, ...rest));

/** Adds a branch under `parent` ('' for the top level) at `index`. */
export const addBranch = asOneStep(addBranchSteps);
/** Moves a branch to another parent and place. */
export const moveBranch = asOneStep(moveBranchSteps);
export const indent = asOneStep(indentSteps);
export const outdent = asOneStep(outdentSteps);
/** Takes 1 line out. Its branches move up to take its place. */
export const removeLine = asOneStep(removeLineSteps);
export const followBoard = asOneStep(followBoardSteps);
/** Writes a list on the board as a map. Returns the new things. */
export const plantList = asOneStep(plantListSteps);
