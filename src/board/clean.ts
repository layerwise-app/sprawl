/**
 * Checks everything that comes from outside: files, the clipboard, and other
 * people. Unknown fields are dropped and numbers are kept in range, so a
 * broken or hostile file can't break a board.
 */
import { config } from '../config';
import { clamp } from './geometry';
import type { End, Item, Place, TidyState } from './types';

type Raw = Record<string, unknown>;
const { limits } = config;
const FAR = 1_000_000;

const isObject = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const num = (value: unknown, lo = -FAR, hi = FAR): number | undefined =>
  typeof value === 'number' && Number.isFinite(value)
    ? clamp(value, lo, hi)
    : undefined;
const oneOf = <T extends string>(value: unknown, list: readonly T[]) =>
  list.includes(value as T) ? (value as T) : undefined;

export const isId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(value);

export const cleanText = (
  value: unknown,
  max: number = limits.charactersPerNote
) =>
  typeof value === 'string'
    ? value
        .replace(/\r\n?/g, '\n')
        // oxlint-disable-next-line no-control-regex
        .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u2028\u2029]/g, '')
        .slice(0, max)
    : undefined;

/**
 * Photos are files of this app, photos stored for a board, or photos kept in
 * this browser. Never an outside address.
 */
export const isPhotoSource = (value: unknown): value is string =>
  typeof value === 'string' &&
  (/^\/photos\/[a-z0-9-]+\.webp$/.test(value) ||
    /^(photo|local):[A-Za-z0-9_-]{8,40}$/.test(value));

const cleanEnd = (value: unknown): End | undefined => {
  if (!isObject(value)) return undefined;
  const x = num(value.x);
  const y = num(value.y);
  if (x === undefined || y === undefined) return undefined;
  return isId(value.id) ? { x, y, id: value.id } : { x, y };
};

const cleanPlace = (value: unknown): Place | undefined =>
  Array.isArray(value) &&
  value.length === 5 &&
  value.every((n) => num(n) !== undefined)
    ? (value.map((n) => num(n)!) as Place)
    : undefined;

const cleanTidy = (value: unknown): TidyState | null | undefined => {
  if (value === null) return null;
  if (!isObject(value)) return undefined;
  const kind = oneOf(value.kind, ['map', 'columns', 'timeline'] as const);
  const t = num(value.t, 0, 1);
  if (!kind || t === undefined) return undefined;
  const axis = Array.isArray(value.axis) ? value.axis.map((n) => num(n)) : [];
  return axis.length === 3 && axis.every((n) => n !== undefined)
    ? { kind, t, axis: axis as [number, number, number] }
    : { kind, t };
};

/** Keeps the fields that make sense and drops the rest. */
export function cleanFields(raw: unknown): Partial<Item> {
  if (!isObject(raw)) return {};
  const out: Partial<Item> = {};
  const put = <K extends keyof Item>(key: K, value: Item[K] | undefined) => {
    if (value !== undefined) out[key] = value;
  };
  put(
    'kind',
    oneOf(raw.kind, [
      'ink',
      'note',
      'arrow',
      'magnet',
      'photo',
      'frame',
      'meta'
    ] as const)
  );
  put('x', num(raw.x));
  put('y', num(raw.y));
  put('w', num(raw.w, 0));
  put('h', num(raw.h, 0));
  put('rot', num(raw.rot, -360, 360));
  put('z', num(raw.z));
  put('wrap', num(raw.wrap, 40, 4000));
  put('ord', num(raw.ord));
  put('bend', num(raw.bend, -2, 2));
  put('stop', num(raw.stop, 1, 99));
  put('ink', oneOf(raw.ink, ['black', 'blue', 'red', 'green'] as const));
  put('size', oneOf(raw.size, ['s', 'm', 'l', 'xl'] as const));
  put('shape', oneOf(raw.shape, ['none', 'box', 'oval'] as const));
  put('text', cleanText(raw.text));
  for (const key of ['struck', 'link', 'auto', 'head', 'ex'] as const)
    if (typeof raw[key] === 'boolean') out[key] = raw[key];
  for (const key of ['wrap', 'ord', 'parent'] as const)
    if (raw[key] === null) out[key] = null;
  if (raw.parent === '' || isId(raw.parent)) out.parent = raw.parent;
  put('from', cleanEnd(raw.from));
  put('to', cleanEnd(raw.to));
  if (isPhotoSource(raw.src)) out.src = raw.src;
  if (
    Array.isArray(raw.pts) &&
    raw.pts.length >= 4 &&
    raw.pts.length % 4 === 0 &&
    raw.pts.length <= limits.pointsPerStroke * 4 &&
    raw.pts.every((n) => typeof n === 'number' && Number.isFinite(n))
  )
    out.pts = raw.pts.map((n: number, i: number) =>
      i % 4 < 2 ? clamp(n, -FAR, FAR) : clamp(n, 0, 100)
    );
  if (raw.home === null) out.home = null;
  else if (isObject(raw.home)) {
    const mess = cleanPlace(raw.home.mess);
    const tidy = cleanPlace(raw.home.tidy);
    if (mess && tidy) out.home = { mess, tidy };
  }
  if (raw.gone === null) out.gone = null;
  else if (isObject(raw.gone)) {
    const at = num(raw.gone.at, 0, 1e15);
    if (at !== undefined)
      out.gone = {
        at,
        dx: num(raw.gone.dx, -99, 99) ?? 0,
        dy: num(raw.gone.dy, -99, 99) ?? 0,
        ...(raw.gone.clear === true ? { clear: true } : {})
      };
  }
  put('tidy', cleanTidy(raw.tidy));
  return out;
}

/** A complete item with every needed field, or null when it can't be one. */
export function cleanItem(raw: unknown): Item | null {
  if (!isObject(raw) || !isId(raw.id)) return null;
  const fields = cleanFields(raw);
  if (!fields.kind) return null;
  if (fields.kind === 'ink' && !fields.pts) return null;
  if (fields.kind === 'arrow' && !(fields.from && fields.to)) return null;
  if (fields.kind === 'photo' && !fields.src) return null;
  return {
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    rot: 0,
    z: 0,
    ink: 'black',
    size: 'm',
    text: '',
    ...fields,
    id: raw.id,
    kind: fields.kind
  };
}
