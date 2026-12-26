/**
 * Tidy: turns a mess into a map, columns, or a timeline with rules, not AI.
 *
 * It reads the board's structure (see structure.ts), gives every thing a new
 * place, and keeps the old place next to it. The board can rest anywhere
 * between the 2, and at 0 every number is exactly what it was.
 */
import type { Doc } from './doc';
import {
  boundsOf,
  clamp,
  Grid,
  grow,
  lerp,
  overlaps,
  round,
  union
} from './geometry';
import { asMess, structure, type Structure, type Unit } from './structure';
import type { Item, Place, Rect, TidyKind, TidyState } from './types';

const GAP = 9;
const BRANCH = 54;
const BETWEEN = 34;

type Block = { w: number; h: number; put: (x: number, y: number) => void };

export const placeOf = (item: Item): Place =>
  item.kind === 'arrow'
    ? [item.from!.x, item.from!.y, item.bend ?? 0, item.to!.x, item.to!.y]
    : [item.x, item.y, item.rot, item.w, item.h];

export const fieldsAt = (item: Item, p: Place): Partial<Item> =>
  item.kind === 'arrow'
    ? {
        from: { ...item.from!, x: p[0], y: p[1] },
        to: { ...item.to!, x: p[3], y: p[4] },
        ...(item.bend === undefined && !p[2] ? {} : { bend: p[2] })
      }
    : { x: p[0], y: p[1], rot: p[2], w: p[3], h: p[4] };

/** The board's title: the 1 thing written larger than everything else. */
export function titleOf(s: Structure): Unit | null {
  const big = s.roots.filter(
    (u) => u.item.kind === 'note' && u.item.size === 'xl' && u.item.text
  );
  if (big.length === 1) return big[0]!;
  const trees = s.roots.filter((u) => u.children.length);
  if (trees.length === 1 && s.units.size - countOf(trees[0]!) <= 1)
    return trees[0]!;
  return null;
}
const countOf = (unit: Unit): number =>
  1 + unit.children.reduce((n, child) => n + countOf(child), 0);

/** Rounds a place. Tilt and bend keep 1 more digit than positions. */
const tidyUp = (p: number[]) =>
  p.map((v, i) => (i === 2 ? Math.round(v * 100) / 100 : round(v))) as Place;

/** Branches in order, but things joined by an arrow sit next to its start. */
const branches = (unit: Unit): Unit[] =>
  unit.children.some((c) => typeof c.item.ord === 'number')
    ? unit.children
    : [
        ...unit.children.filter((c) => c.via === 'arrow'),
        ...unit.children.filter((c) => c.via !== 'arrow')
      ];

/** A unit's own box once straightened, and how its marks move with it. */
function box(unit: Unit, targets: Map<string, Place>): Block {
  const straight = !unit.extras.length && unit.item.kind !== 'arrow';
  const item = unit.item;
  const r = straight
    ? { x: item.x, y: item.y, w: item.w, h: item.h }
    : unit.bounds;
  return {
    w: Math.max(r.w, 8),
    h: Math.max(r.h, 8),
    put(x, y) {
      const dx = x - r.x;
      const dy = y - r.y;
      for (const member of [item, ...unit.extras]) {
        const p = placeOf(member);
        targets.set(
          member.id,
          member.kind === 'arrow'
            ? [p[0] + dx, p[1] + dy, p[2], p[3] + dx, p[4] + dy]
            : [p[0] + dx, p[1] + dy, straight ? 0 : p[2], p[3], p[4]]
        );
      }
    }
  };
}

/** Stacks blocks in order, starting a new column when 1 gets too tall. */
function stack(
  blocks: Block[],
  gapY: number,
  gapX: number,
  tallest: number,
  align: 'start' | 'end' = 'start'
): Block {
  const limit = Math.max(tallest, ...blocks.map((b) => b.h));
  const columns: { blocks: Block[]; w: number; h: number }[] = [];
  for (const block of blocks) {
    const last = columns[columns.length - 1];
    if (last && last.h + gapY + block.h <= limit) {
      last.blocks.push(block);
      last.h += gapY + block.h;
      last.w = Math.max(last.w, block.w);
    } else columns.push({ blocks: [block], w: block.w, h: block.h });
  }
  if (align === 'end') columns.reverse();
  return {
    w:
      columns.reduce((n, c) => n + c.w, 0) +
      gapX * Math.max(0, columns.length - 1),
    h: Math.max(0, ...columns.map((c) => c.h)),
    put(x, y) {
      let cx = x;
      for (const column of columns) {
        let cy = y;
        for (const block of column.blocks) {
          block.put(align === 'end' ? cx + column.w - block.w : cx, cy);
          cy += block.h + gapY;
        }
        cx += column.w + gapX;
      }
    }
  };
}

const area = (blocks: Block[]) =>
  blocks.reduce((n, b) => n + (b.w + GAP) * (b.h + GAP), 0);

function framed(unit: Unit, targets: Map<string, Place>): Block {
  const kids = unit.children.map((child) => branch(child, targets, 'right'));
  const inner = stack(kids, 30, 40, Math.sqrt(area(kids)) * 0.95);
  const w = Math.max(inner.w + 56, unit.item.text ? 180 : 60);
  const h = inner.h + 56;
  const head = 34;
  return {
    w,
    h: h + head,
    put(x, y) {
      targets.set(unit.id, [x, y + head, 0, w, h]);
      inner.put(x + 28, y + head + 28);
    }
  };
}

/** A thing with its branches growing to 1 side. */
function branch(
  unit: Unit,
  targets: Map<string, Place>,
  side: 'left' | 'right'
): Block {
  if (unit.item.kind === 'frame') return framed(unit, targets);
  const own = box(unit, targets);
  if (!unit.children.length) return own;
  const kids = branches(unit).map((child) => branch(child, targets, side));
  const inner = stack(
    kids,
    GAP,
    34,
    Math.max(520, Math.sqrt(area(kids)) * 1.1),
    side === 'left' ? 'end' : 'start'
  );
  const h = Math.max(own.h, inner.h);
  const w = own.w + BRANCH + inner.w;
  return {
    w,
    h,
    put(x, y) {
      own.put(side === 'left' ? x + w - own.w : x, y + (h - own.h) / 2);
      inner.put(side === 'left' ? x : x + own.w + BRANCH, y + (h - inner.h) / 2);
    }
  };
}

/** A thing with everything that belongs to it listed below. */
function column(unit: Unit, targets: Map<string, Place>, tallest: number): Block {
  if (unit.item.kind === 'frame') return framed(unit, targets);
  const own = box(unit, targets);
  if (!unit.children.length) return own;
  const inner = stack(
    branches(unit).map((child) => column(child, targets, tallest)),
    18,
    34,
    tallest
  );
  const indent = 24;
  // An arrow needs room to be an arrow.
  const drop = branches(unit)[0]!.via === 'arrow' ? 42 : 20;
  return {
    w: Math.max(own.w, indent + inner.w),
    h: own.h + drop + inner.h,
    put(x, y) {
      own.put(x, y);
      inner.put(x + indent, y + own.h + drop);
    }
  };
}

function mapLayout(s: Structure, targets: Map<string, Place>, shape: number): Block {
  const title = titleOf(s);
  const arms = title
    ? [...title.children, ...s.roots.filter((u) => u !== title)]
    : s.roots;
  const make = (unit: Unit, side: 'left' | 'right') =>
    branch(unit, targets, side);
  const blocks = arms.map((unit) => make(unit, 'right'));
  if (!title || !arms.length)
    return stack(
      title ? [box(title, targets)] : blocks,
      BETWEEN,
      90,
      Math.sqrt(area(blocks) / shape) * 1.2
    );
  const own = box(title, targets);
  let best: { score: number; middle: number[]; cut: number; side: number[] } | null =
    null;
  // Loose things may sit above and below the title. Branches never do.
  const narrow = blocks
    .map((b, i) => ({ i, w: b.w }))
    .filter(
      ({ i, w }) =>
        arms[i]!.parent !== title && !arms[i]!.children.length && w <= Math.max(own.w * 1.15, 420)
    )
    .sort((a, b) => a.w - b.w || a.i - b.i)
    .map((b) => b.i);
  for (let c = 0; c <= Math.min(6, narrow.length); c++) {
    const middle = narrow.slice(0, c).sort((a, b) => a - b);
    const side = blocks.map((_, i) => i).filter((i) => !middle.includes(i));
    if (c && !side.length && blocks.length > 2) continue;
    const tall = (list: number[]) =>
      list.reduce((n, i) => n + blocks[i]!.h + BETWEEN, -BETWEEN);
    const wide = (list: number[]) =>
      Math.max(0, ...list.map((i) => blocks[i]!.w));
    for (let cut = 0; cut <= side.length; cut++) {
      const a = side.slice(0, cut);
      const b = side.slice(cut);
      const h = Math.max(tall(a), tall(b), own.h + tall(middle) + BETWEEN * 2);
      const w =
        wide(a) + wide(b) + Math.max(own.w, wide(middle)) + (a.length ? 100 : 0) + (b.length ? 100 : 0);
      // The smaller it has to be drawn to fit, the worse it is.
      const score = Math.max(w / shape, h) + Math.abs(tall(a) - tall(b)) * 0.02 + c * 12;
      if (!best || score < best.score) best = { score, middle, cut, side };
    }
  }
  const { middle, cut, side } = best!;
  const left = side.slice(0, cut).map((i) => make(arms[i]!, 'left'));
  const right = side.slice(cut).map((i) => blocks[i]!);
  const half = Math.ceil(middle.length / 2);
  const all = Infinity;
  const L = stack(left, BETWEEN, 0, all, 'end');
  const R = stack(right, BETWEEN, 0, all);
  const T = stack(middle.slice(0, half).map((i) => blocks[i]!), BETWEEN, 0, all);
  const B = stack(middle.slice(half).map((i) => blocks[i]!), BETWEEN, 0, all);
  const midW = Math.max(own.w, T.w, B.w);
  const topH = T.h ? T.h + 76 : 0;
  const lowH = B.h ? B.h + 76 : 0;
  const reach = Math.max(own.h / 2 + topH, L.h / 2, R.h / 2);
  const lower = Math.max(own.h / 2 + lowH, L.h / 2, R.h / 2);
  const lw = L.w ? L.w + 100 : 0;
  return {
    w: lw + midW + (R.w ? 100 + R.w : 0),
    h: reach + lower,
    put(x, y) {
      const cy = y + reach;
      if (left.length) L.put(x, cy - L.h / 2);
      own.put(x + lw + (midW - own.w) / 2, cy - own.h / 2);
      if (T.h) T.put(x + lw + (midW - T.w) / 2, cy - own.h / 2 - topH);
      if (B.h) B.put(x + lw + (midW - B.w) / 2, cy + own.h / 2 + 76);
      if (right.length) R.put(x + lw + midW + 100, cy - R.h / 2);
    }
  };
}

/** Fills columns from the top, as tall as it takes to fit the space best. */
function pack(blocks: Block[], shape: number, headH = 0, leastW = 0): Block {
  const highest = Math.max(1, ...blocks.map((b) => b.h));
  const all = blocks.reduce((n, b) => n + b.h + 52, 0);
  let best: Block | null = null;
  let bestSize = Infinity;
  for (let tall = highest; ; tall *= 1.12) {
    const block = stack(blocks, 52, 64, tall);
    const size = Math.max(Math.max(block.w, leastW) / shape, block.h + headH);
    if (size < bestSize) {
      best = block;
      bestSize = size;
    }
    if (tall >= all) return best!;
  }
}

function columnsLayout(s: Structure, targets: Map<string, Place>, shape: number): Block {
  const title = titleOf(s);
  const heads = title
    ? [...title.children, ...s.roots.filter((u) => u !== title)]
    : s.roots;
  // Things that belong to nothing share columns of their own.
  const alone = heads.filter((u) => !u.children.length && u.item.kind !== 'frame');
  const groups = heads.filter((u) => !alone.includes(u));
  const own = title ? box(title, targets) : null;
  const headH = own ? own.h + 52 : 0;
  let body: Block | null = null;
  let size = Infinity;
  for (const tallest of [420, 640, 960]) {
    const blocks = groups.map((u) => column(u, targets, tallest));
    if (alone.length)
      blocks.push(
        stack(
          alone.map((u) => box(u, targets)),
          18,
          34,
          tallest
        )
      );
    const next = pack(blocks, shape, headH);
    const fits = Math.max(next.w / shape, next.h + headH);
    if (fits < size * 0.97) {
      body = next;
      size = fits;
    }
  }
  const under = body!;
  if (!own) return under;
  return {
    w: Math.max(own.w, under.w),
    h: headH + under.h,
    put(x, y) {
      own.put(x, y);
      under.put(x, y + headH);
    }
  };
}

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const DAYS = 'mon tue wed thu fri sat sun'.split(' ');
type When = { type: 'date' | 'day' | 'count' | 'time'; at: number; year: boolean };

/** Finds a date, a weekday, a numbered step, or a time in a text. */
export function whenOf(text: string): When | null {
  const t = text.toLowerCase();
  const month =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?(?:\s+(\d{1,2})(?:st|nd|rd|th)?\b)?(?:,?\s+(\d{4})\b)?/.exec(
      t
    );
  if (month && (month[2] || month[3] || month[1] !== 'may')) {
    const m = MONTHS.indexOf(month[1]!.slice(0, 3));
    return {
      type: 'date',
      at: Number(month[3] ?? 0) * 372 + m * 31 + Number(month[2] ?? 1),
      year: Boolean(month[3])
    };
  }
  const slash = /\b(1[0-2]|[1-9])\/([12]\d|3[01]|[1-9])\b(?!\/?\d)/.exec(t);
  if (slash)
    return {
      type: 'date',
      at: (Number(slash[1]) - 1) * 31 + Number(slash[2]),
      year: false
    };
  const step =
    /\b(?:week|day|step|stage|phase|act|scene|night|round|part|minute)\s+(\d{1,3})\b/.exec(t);
  if (step) return { type: 'count', at: Number(step[1]), year: false };
  const clock = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b(\d{1,2}):(\d{2})\b/.exec(t);
  if (clock) {
    const h = Number(clock[1] ?? clock[4]);
    const m = Number(clock[2] ?? clock[5] ?? 0);
    const late = clock[3] === 'pm' && h < 12 ? 12 : clock[3] === 'am' && h === 12 ? -12 : 0;
    return { type: 'time', at: (h + late) * 60 + m, year: false };
  }
  const year = /\b(1[5-9]\d\d|20\d\d)\b/.exec(t);
  if (year) return { type: 'date', at: Number(year[1]) * 372, year: true };
  const day = /\b(mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?s?\b/.exec(t);
  if (day)
    return { type: 'day', at: DAYS.indexOf(day[1]!.slice(0, 3)), year: false };
  return null;
}

function timelineLayout(
  s: Structure,
  targets: Map<string, Place>,
  shape: number
): Block & { axis?: () => [number, number, number] } {
  const title = titleOf(s);
  const found: { unit: Unit; when: When }[] = [];
  for (const unit of s.units.values()) {
    const when = unit !== title ? whenOf(unit.item.text) : null;
    if (when) found.push({ unit, when });
  }
  const tally = new Map<When['type'], number>();
  for (const { when } of found) tally.set(when.type, (tally.get(when.type) ?? 0) + 1);
  const type = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0];
  let dated = found.filter((f) => f.when.type === type);
  if (dated.length < 2) {
    // Without dates, a timeline runs left to right, as things were written.
    const units = (
      title ? [...title.children, ...s.roots.filter((u) => u !== title)] : [...s.roots]
    ).sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
    dated = units.map((unit, i) => ({
      unit,
      when: { type: 'count' as const, at: i, year: false }
    }));
  } else if (type === 'date' && dated.some((d) => !d.when.year)) {
    // "Nov, Dec, Jan" crosses a new year: start after the longest quiet time.
    const plain = dated.filter((d) => !d.when.year);
    const days = [...new Set(plain.map((d) => d.when.at))].sort((a, b) => a - b);
    let start = days[0]!;
    let quiet = 372 - (days[days.length - 1]! - days[0]!);
    for (let i = 1; i < days.length; i++)
      if (days[i]! - days[i - 1]! > quiet + 60) {
        quiet = days[i]! - days[i - 1]!;
        start = days[i]!;
      }
    const years = dated.filter((d) => d.when.year).map((d) => Math.floor(d.when.at / 372));
    const year = years.length ? Math.min(...years) : 2000;
    for (const d of plain)
      d.when = {
        ...d.when,
        at: d.when.at + (year + (d.when.at < start ? 1 : 0)) * 372
      };
  }
  // A dated thing that is joined to an undated one stays where it belongs.
  const every = new Set(dated.map((d) => d.unit));
  const joined = dated.filter(
    (d) => d.unit.via === 'arrow' && d.unit.parent && !every.has(d.unit.parent)
  );
  if (dated.length - joined.length > 1) dated = dated.filter((d) => !joined.includes(d));
  const onLine = new Set(dated.map((d) => d.unit));
  dated.sort((a, b) => a.when.at - b.when.at || a.unit.bounds.y - b.unit.bounds.y);

  // Anything not on the line itself stays with the nearest thing that is.
  const cut = (unit: Unit): Unit => ({
    ...unit,
    children: unit.children.filter((c) => !onLine.has(c)).map(cut)
  });
  const groups: Unit[][] = [];
  let last: number | null = null;
  for (const d of dated) {
    if (last === d.when.at) groups[groups.length - 1]!.push(cut(d.unit));
    else groups.push([cut(d.unit)]);
    last = d.when.at;
  }
  const blocks = groups.map((group) =>
    stack(
      group.map((unit) => column(unit, targets, 420)),
      22,
      34,
      520
    )
  );
  const under = (unit: Unit): boolean =>
    onLine.has(unit) || (unit.parent !== null && under(unit.parent));
  const rest = [...s.units.values()]
    .filter((u) => u !== title && !under(u) && (!u.parent || u.parent === title))
    .map((u) => column(cut(u), targets, 420));
  const own = title ? box(title, targets) : null;

  const xs: number[] = [];
  const free = [0, 0];
  let before = -70;
  blocks.forEach((block, i) => {
    const x = Math.max(free[i % 2]!, before + 70);
    xs.push(x);
    free[i % 2] = x + block.w + 44;
    before = x;
  });
  const lineW = Math.max(...free) - 44;
  const above = Math.max(0, ...blocks.filter((_, i) => i % 2 === 0).map((b) => b.h));
  const below = Math.max(0, ...blocks.filter((_, i) => i % 2).map((b) => b.h));
  const headH = own ? own.h + 56 : 0;
  const others = pack(rest, shape, headH + above + below + 150, lineW);
  let axis: [number, number, number] = [0, 0, 0];
  return {
    w: Math.max(lineW, others.w, own?.w ?? 0),
    h: headH + above + 60 + below + (rest.length ? 90 + others.h : 0),
    put(x, y) {
      own?.put(x, y);
      const lineY = y + headH + above + 30;
      blocks.forEach((block, i) =>
        block.put(x + xs[i]!, i % 2 ? lineY + 30 : lineY - 30 - block.h)
      );
      others.put(x, lineY + 30 + below + 90);
      axis = [round(x - 20), round(lineY), round(x + lineW + 30)];
    },
    axis: () => axis
  };
}

export type TidyPlan = {
  /** Where each thing goes, and where it was. */
  homes: Map<string, { mess: Place; tidy: Place }>;
  state: TidyState;
};

/** Works out new places for `items` without moving anything. */
export function planTidy(
  items: Item[],
  kind: TidyKind,
  others: Item[] = [],
  /** Width over height of the space it should fit. */
  shape = 1.7
): TidyPlan {
  const s = structure(items);
  const byId = new Map(items.map((item) => [item.id, item]));
  const targets = new Map<string, Place>();
  const block =
    kind === 'map'
      ? mapLayout(s, targets, shape)
      : kind === 'columns'
        ? columnsLayout(s, targets, shape)
        : timelineLayout(s, targets, shape);
  const was = union([...s.units.values()].map((u) => u.bounds)) ?? {
    x: 0,
    y: 0,
    w: 0,
    h: 0
  };
  let x = Math.round(was.x + was.w / 2 - block.w / 2);
  let y = Math.round(was.y + was.h / 2 - block.h / 2);
  if (others.length) {
    // A tidied part finds the nearest open space next to the rest.
    const grid = new Grid<Rect>(400);
    for (const other of others)
      if (other.kind !== 'arrow') grid.add(boundsOf(other), boundsOf(other));
    const isFree = (px: number, py: number) => {
      const r = grow({ x: px, y: py, w: block.w, h: block.h }, 24);
      for (const other of grid.near(r)) if (overlaps(r, other)) return false;
      return true;
    };
    search: for (let ring = 0; ring < 90; ring++) {
      const step = ring * 60;
      const n = ring ? 16 : 1;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const px = x + Math.round(Math.cos(a) * step);
        const py = y + Math.round(Math.sin(a) * step);
        if (isFree(px, py)) {
          x = px;
          y = py;
          break search;
        }
      }
    }
  }
  block.put(x, y);

  const delta = (unit: Unit | null): [number, number] => {
    const to = unit && targets.get(unit.id);
    if (!to) return [0, 0];
    const from = placeOf(unit.item);
    return [to[0] + to[3] / 2 - from[0] - from[3] / 2, to[1] + to[4] / 2 - from[1] - from[4] / 2];
  };
  for (const [id, [a, b]] of s.ends) {
    if (targets.has(id)) continue;
    const p = placeOf(asMess(byId.get(id)!));
    const [ax, ay] = delta(a ?? b);
    const [bx, by] = delta(b ?? a);
    // Long curves made sense around the mess; between neighbors they don't.
    targets.set(id, [p[0] + ax, p[1] + ay, clamp(p[2], -0.12, 0.12), p[3] + bx, p[4] + by]);
  }
  const homes: TidyPlan['homes'] = new Map();
  for (const item of items) {
    const mess = item.home?.mess ?? placeOf(item);
    const tidy = targets.get(item.id);
    homes.set(item.id, {
      mess,
      tidy: tidy ? tidyUp(tidy) : mess
    });
  }
  const axis = (block as Block & { axis?: () => TidyState['axis'] }).axis?.();
  return { homes, state: axis ? { kind, t: 1, axis } : { kind, t: 1 } };
}

export const between = (
  home: { mess: Place; tidy: Place },
  t: number
): Place =>
  t <= 0
    ? home.mess
    : t >= 1
      ? home.tidy
      : tidyUp(home.mess.map((v, i) => lerp(v, home.tidy[i]!, t)));

/** Moves tidied things to a point between the mess and the tidy board. */
export function settleAt(doc: Doc, t: number) {
  doc.change(() => {
    for (const item of doc.live())
      if (item.home) doc.set(item.id, fieldsAt(item, between(item.home, t)));
    const tidy = doc.meta?.tidy;
    if (tidy) doc.set(doc.meta!.id, { tidy: { ...tidy, t } });
  });
}

/** Saves a plan on the board and moves everything into place. */
export function applyTidy(doc: Doc, plan: TidyPlan, t = 1) {
  doc.change(() => {
    for (const item of doc.live()) {
      const home = plan.homes.get(item.id);
      if (home)
        doc.set(item.id, { ...fieldsAt(item, between(home, t)), home });
      else if (item.home) doc.set(item.id, { home: null });
    }
    if (doc.meta) doc.set(doc.meta.id, { tidy: { ...plan.state, t } });
  });
}

/** Keeps things where they are now and forgets the mess. */
export function keepTidy(doc: Doc) {
  doc.change(() => {
    for (const item of doc.live()) if (item.home) doc.set(item.id, { home: null });
    if (doc.meta?.tidy) doc.set(doc.meta.id, { tidy: null });
  });
}

/** A hand-moved thing keeps its way back to the mess. */
export function homeAfterMove(
  item: Item,
  next: Place,
  t: number
): Partial<Item> {
  if (!item.home) return {};
  if (t <= 0) return { home: { mess: next, tidy: item.home.tidy } };
  const { mess } = item.home;
  return {
    home: {
      mess,
      tidy: t >= 1 ? next : tidyUp(next.map((v, i) => mess[i]! + (v - mess[i]!) / t))
    }
  };
}
