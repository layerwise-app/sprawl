/**
 * Reads the sample boards and starting boards in src/content/. They are plain
 * JSON files made to be edited by hand; README.md describes the format.
 */
import { config, type Ink } from '../config';
import { hash, random, round } from './geometry';
import { fitNote, inkFields } from './ink';
import { smooth } from './lettering';
import type { Item, Shape, Size } from './types';

type At = [number, number];
type Common = { id?: string; ink?: Ink; example?: boolean };
export type Thing = Common &
  (
    | {
        text: string;
        at: At;
        size?: Size;
        around?: 'box' | 'oval';
        tilt?: number;
        struck?: boolean;
        wrap?: number;
        under?: string;
      }
    | { arrow: [string | At, string | At]; bend?: number; head?: boolean }
    | { draw: string; at: At; scale?: number; shows: string; size?: Size }
    | { scribble: At[][]; shows?: string; size?: Size }
    | { photo: string; at: At; width: number; tilt?: number }
    | { magnet: number; at: At }
    | { frame: string; at: At; to: At }
  );

export type BoardContent = {
  slug: string;
  title: string;
  /** 1 or 2 sentences for lists and search engines. */
  about: string;
  /** Doodles: strokes as "x,y x,y | x,y x,y". `*` marks a sharp corner. */
  drawings?: Record<string, string>;
  things: Thing[];
};

type PhotoInfo = { file: string; alt: string; width: number; height: number };

const files = import.meta.glob<BoardContent>('../content/*/*.json', {
  eager: true,
  import: 'default'
});
import photoList from '../content/photos.json';
export const photos = photoList as Record<string, PhotoInfo & Record<string, unknown>>;

function pick(folder: string, names: readonly string[]): BoardContent[] {
  return names.map((name) => {
    const found = files[`../content/${folder}/${name}.json`];
    if (!found)
      throw new Error(
        `src/config.ts lists "${name}", but src/content/${folder}/${name}.json doesn’t exist.`
      );
    return { ...found, slug: name };
  });
}

export const samples = pick('boards', config.samples);
export const starters = pick('starters', config.starters);
/** The first board. Phones get the same things, stacked to fit a tall screen. */
export const welcome = (phone = false) =>
  files[`../content/welcome/${phone ? 'phone' : 'welcome'}.json`]!;

function hand(
  strokes: { x: number; y: number; sharp?: boolean }[][],
  seed: string
): number[][] {
  return strokes.map((points, s) => {
    const rnd = random(hash(seed, s));
    const shaky = points.map((p) => ({
      ...p,
      x: p.x + (rnd() - 0.5) * 1.6,
      y: p.y + (rnd() - 0.5) * 1.6
    }));
    const xy = smooth(shaky, 5);
    const n = xy.length / 2;
    const a = rnd() * 6;
    const pts: number[] = [];
    for (let i = 0; i < n; i++) {
      const t = n > 1 ? i / (n - 1) : 0;
      pts.push(
        xy[i * 2]!,
        xy[i * 2 + 1]!,
        Math.round(84 + 12 * Math.sin(t * 7 + a)),
        Math.round(8 + 46 * t * (0.6 + 0.4 * Math.sin(t * 5 + a)))
      );
    }
    return pts;
  });
}

const cache = new Map<BoardContent, Item[]>();

/** Builds the items of a sample or starting board. */
export function build(board: BoardContent): Item[] {
  const known = cache.get(board);
  if (known) return known.map((item) => ({ ...item }));
  const items: Item[] = [];
  const problem = (i: number, text: string) =>
    new Error(`${board.title}, thing ${i + 1}: ${text}`);
  const ids = new Set(board.things.map((t) => t.id).filter(Boolean));
  board.things.forEach((thing, i) => {
    const id = thing.id ?? `${board.slug ?? 'w'}-${i}`;
    const base = {
      id,
      x: 0,
      y: 0,
      w: 0,
      h: 0,
      rot: 0,
      z: i + 1,
      ink: thing.ink ?? 'black',
      size: 'm' as Size,
      text: '',
      ...(thing.example ? { ex: true } : {})
    };
    if ('text' in thing) {
      const item: Item = {
        ...base,
        kind: 'note',
        text: thing.text,
        x: thing.at[0],
        y: thing.at[1],
        rot: thing.tilt ?? 0,
        size: thing.size ?? 'm',
        shape: (thing.around ?? 'none') as Shape,
        ...(thing.struck ? { struck: true } : {}),
        ...(thing.wrap ? { wrap: thing.wrap } : {}),
        ...(thing.under ? { parent: thing.under, link: true } : {})
      };
      if (!thing.text) item.h = 60;
      fitNote(item);
      items.push(item);
    } else if ('arrow' in thing) {
      const end = (e: string | At) => {
        if (typeof e !== 'string') return { x: e[0], y: e[1] };
        if (!ids.has(e)) throw problem(i, `nothing has the id "${e}".`);
        return { x: 0, y: 0, id: e };
      };
      items.push({
        ...base,
        kind: 'arrow',
        from: end(thing.arrow[0]),
        to: end(thing.arrow[1]),
        bend: thing.bend ?? 0,
        head: thing.head ?? true
      });
    } else if ('draw' in thing || 'scribble' in thing) {
      let strokes: { x: number; y: number; sharp?: boolean }[][];
      if ('draw' in thing) {
        const source = board.drawings?.[thing.draw];
        if (!source) throw problem(i, `no drawing is called "${thing.draw}".`);
        const k = thing.scale ?? 1;
        strokes = source.split('|').map((part) =>
          part
            .trim()
            .split(/\s+/)
            .map((token) => {
              const [x, y] = token.replace('*', '').split(',').map(Number);
              return {
                x: thing.at[0] + x! * k,
                y: thing.at[1] + y! * k,
                sharp: token.endsWith('*')
              };
            })
        );
      } else
        strokes = thing.scribble.map((s) => s.map(([x, y]) => ({ x, y })));
      hand(strokes, id).forEach((pts, s) =>
        items.push({
          ...base,
          id: s ? `${id}_${s}` : id,
          kind: 'ink',
          size: thing.size ?? 'm',
          text: s ? '' : (thing.shows ?? ''),
          ...inkFields(pts)
        })
      );
    } else if ('photo' in thing) {
      const photo = photos[thing.photo];
      if (!photo)
        throw problem(i, `src/content/photos.json has no "${thing.photo}".`);
      items.push({
        ...base,
        kind: 'photo',
        src: `/photos/${photo.file}.webp`,
        text: photo.alt,
        x: thing.at[0],
        y: thing.at[1],
        w: thing.width,
        h: round((thing.width * photo.height) / photo.width),
        rot: thing.tilt ?? 0
      });
    } else if ('magnet' in thing)
      items.push({
        ...base,
        kind: 'magnet',
        x: thing.at[0],
        y: thing.at[1],
        w: 30,
        h: 30,
        stop: thing.magnet
      });
    else if ('frame' in thing)
      items.push({
        ...base,
        kind: 'frame',
        text: thing.frame,
        x: thing.at[0],
        y: thing.at[1],
        w: thing.to[0] - thing.at[0],
        h: thing.to[1] - thing.at[1]
      });
  });
  // Arrows remember where their ends are, in case a thing is erased.
  const byId = new Map(items.map((item) => [item.id, item]));
  for (const item of items)
    for (const end of [item.from, item.to])
      if (end?.id) {
        const target = byId.get(end.id)!;
        end.x = round(target.x + target.w / 2);
        end.y = round(target.y + target.h / 2);
      }
  cache.set(board, items);
  return items.map((item) => ({ ...item }));
}
