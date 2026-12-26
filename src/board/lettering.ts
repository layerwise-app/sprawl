/**
 * The board's handwriting, drawn for this app as pen strokes.
 *
 * Each letter lives on a small grid: capitals start at y 0, small letters at
 * y 6, everything stands on y 16, and tails hang to y 21. `|` lifts the pen and
 * `*` marks a sharp corner. The pen passes smoothly through all other points.
 * No 2 letters come out the same: size, tilt, and height wander a little,
 * always the same way for the same place in the same note.
 */
import { hash } from './geometry';
import type { Size } from './types';

const LETTERS: Record<string, string> = {
  a: '8.4,7.7 5.6,6.1 2.2,7.8 1,11.8 2.4,15.4 5.4,15.4 8.2,12.2 | 8.8,6.6 8.4,11 8.9,14.8 10.2,16',
  b: '1.3,0 1,8 1.1,15.6 | 1,10.4 3.6,6.8 7,7.2 8.6,11 7.2,15 4,16.2 1.1,14.4',
  c: '8,8 5.2,6 2.2,7.8 1,11.4 2.2,15 5.2,16.2 8.4,14.6',
  d: '8.2,8.2 5.2,6.3 2.1,8 1,12 2.6,15.7 5.6,15.4 8.3,12.2 | 9,0 8.6,8 9,16.1',
  e: '1.4,11.2 5,10.9 8.2,9.6 7.2,6.8 4.6,6.1 1.9,8.2 1.1,12 2.9,15.5 6,16.1 8.8,14.2',
  f: '7.6,1.2 5.2,0.3 3.6,2.8 3.3,9 3.4,16.3 | 0.6,7.1 3.6,6.8 6.8,6.4',
  g: '8.2,8 5.2,6.2 2.1,8 1.1,11.6 2.7,14.8 5.5,14.6 8.2,11.6 | 8.8,6.6 8.8,13 8.1,19 5.4,21.4 1.8,19.8',
  h: '1.5,0 1.2,8 1.2,16.1 | 1.2,11.2 3.8,7.1 6.8,7 7.9,10 8,16.1',
  i: '1.3,6.5 1.1,11 1.4,16.1 | 1.4,2.2 1.7,2.9',
  j: '4.1,6.5 4.2,14 3.4,19.4 0.4,20.6 | 4.4,2.2 4.6,2.9',
  k: '1.5,0 1.2,8 1.2,16.1 | 7.3,6.7 4.2,9.7 1.4,11.6* 4.3,13.2 8,16.3',
  l: '1.7,0 1.4,8 1.5,14 2.8,16.2',
  m: '1.2,6.6 1.2,11 1.2,16.1 | 1.2,10.6 3.5,6.9 5.6,7 6.4,10 6.4,16.1 | 6.4,10.6 8.8,6.8 11,7 11.9,10 12.1,16.1',
  n: '1.2,6.6 1.2,11 1.2,16.1 | 1.2,10.8 3.7,6.9 6.7,6.9 7.8,10 8,16.1',
  o: '5.2,6.2 2.2,7.7 1,11.3 2.3,15.1 5.2,16.1 8.2,14.1 9,10.4 7.5,7.1 4.7,6.1',
  p: '1.3,6.6 1.3,14 1.1,21.4 | 1.3,9.8 3.9,6.5 7.2,7 8.7,10.6 7.2,14.6 4.2,15.9 1.4,14.2',
  q: '8.2,8 5.2,6.2 2.1,8 1,11.8 2.6,15.2 5.4,15 8.3,12.2 | 8.8,6.6 8.6,14 8.7,21.4 10.6,19.8',
  r: '1.3,6.6 1.3,11 1.3,16.1 | 1.3,11.2 3.3,7.5 6.8,6.7',
  s: '7.4,7.5 4.6,6 1.9,7.3 2.4,9.9 5.4,11.2 7.5,13.4 6.1,15.7 3.4,16.2 0.8,15',
  t: '3.6,1.6 3.3,8 3.4,13.8 4.9,16.2 7.2,15.3 | 0.6,6.7 3.6,6.4 6.8,6',
  u: '1.2,6.6 1.1,12 2.6,15.8 5.4,15.6 7.9,12.6 | 8.1,6.6 8,12 8.7,16.1',
  v: '0.8,6.6 2.6,11.6 4.5,16.1* 6.4,11.4 8.3,6.3',
  w: '0.8,6.6 2.1,11.6 3.6,16.1* 5,12 6.3,8.4* 7.6,12.4 9.1,16.1* 10.6,11.4 12,6.3',
  x: '1,6.6 4.4,11.2 8.2,16.2 | 8,6.4 4.4,11.4 0.8,16.2',
  y: '1,6.6 2.5,11 4.8,14.4 | 8.4,6.4 6.2,12.4 4,18 0.8,21.2',
  z: '1,7 4.4,6.8 7.8,6.6* 4.4,11.4 1,15.8* 4.4,15.9 8.4,15.6',
  A: '5.2,0.4 3.2,8 0.7,16.2 | 5.2,0.4 7.6,8 10,16.2 | 2,11 5,10.6 8.5,10.3',
  B: '1.5,0.8 1.2,8 1.3,16 | 1.2,1.1 4.8,0.4 7.5,2.5 6.4,6 2,7.7* 6.4,8 8.8,11.3 7.2,15 3.8,16.2 1.2,15.9',
  C: '9.6,2.8 6.6,0.4 3,2.3 1,7.6 1.9,13 5.2,16.2 9.8,13.9',
  D: '1.6,0.8 1.3,8 1.4,16 | 0.6,1.1 5,0.8 9,4 9.8,8.8 7.6,13.8 3.8,16 0.8,16.1',
  E: '8.2,0.8 4.8,0.9 1.5,1* 1.2,8 1.3,15.9* 4.8,15.9 8.6,15.5 | 1.3,8.1 4,7.9 7.2,7.7',
  F: '8.4,0.8 4.8,0.9 1.5,1* 1.2,8 1.3,16.2 | 1.3,8.3 4,8 7,7.9',
  G: '9.4,3 6.4,0.4 2.8,2.3 1,7.6 2,13.4 5.4,16.2 8.9,14.2 9.6,9.4* 8,9.3 5.8,9.6',
  H: '1.5,0.6 1.2,8 1.3,16.2 | 9,0.4 9,8 9.2,16.2 | 1.3,8.5 5,8.2 9,7.9',
  I: '0.7,1 3.1,0.8 5.7,0.7 | 3.2,0.9 3.1,8 3.2,16 | 0.6,16.1 3.2,16 5.9,15.8',
  J: '7.2,0.6 7.2,8 6.5,14 3.9,16.3 0.8,13.9',
  K: '1.5,0.4 1.2,8 1.3,16.2 | 8.6,0.6 5,5 1.5,8.9* 5,11.6 9.3,16.3',
  L: '1.5,0.4 1.2,8 1.3,15.8* 4.4,15.9 8.2,15.5',
  M: '1,16.2 1.7,8 2.4,0.8* 4.2,6 6.3,11.4* 8.6,6 10.7,0.6* 11.3,8 11.9,16.2',
  N: '1.2,16.2 1.3,8 1.5,0.8* 5,8 9,15.8* 9.2,8 9.3,0.4',
  O: '5.8,0.5 2.5,2.6 1,8 2.3,13.6 5.6,16.2 9.3,13.8 10.5,8.4 9,2.6 5.3,0.4',
  P: '1.5,0.8 1.2,8 1.3,16.2 | 1.2,1.2 4.8,0.5 8.2,2.6 7.8,6.6 4.5,8.8 1.4,9.1',
  Q: '5.8,0.5 2.5,2.6 1,8 2.3,13.6 5.6,16.2 9.3,13.8 10.5,8.4 9,2.6 5.3,0.4 | 6.6,12 8.6,14.4 11.2,17',
  R: '1.5,0.8 1.2,8 1.3,16.2 | 1.2,1.2 4.8,0.5 8,2.6 7.1,6.4 4.2,8.2 1.4,8.7* 4.8,11.4 9,16.3',
  S: '8.4,2.5 5.4,0.4 2.1,1.9 1.8,5.4 4.8,7.8 8.1,10.2 8.4,13.8 5.3,16.3 1,14.5',
  T: '0.4,1.1 5,0.8 9.9,0.5 | 5.2,0.8 5,8 5.1,16.2',
  U: '1.3,0.6 1.1,8 2.1,14 5.1,16.3 8.2,14.2 9.2,8 9.2,0.4',
  V: '0.6,0.6 3,8.6 5.2,16.2* 7.4,8 9.8,0.4',
  W: '0.6,0.6 2.3,8.6 4,16.2* 5.8,10 7.4,4.4* 9.1,10 10.8,16.2* 12.6,8 14.1,0.4',
  X: '0.8,0.6 4.6,8 9.3,16.2 | 9.1,0.4 4.8,8.4 0.6,16.2',
  Y: '0.6,0.6 2.9,4.6 4.9,8.4 | 9.4,0.4 6.8,5 4.9,8.7 4.8,16.2',
  Z: '1,1.1 5,0.8 9,0.6* 5,8 0.8,15.8* 5,15.9 9.7,15.5',
  '0': '5,0.6 2.1,3 1,8.4 2.3,14 5,16.2 7.9,13.8 8.7,8 7.5,2.8 4.6,0.6',
  '1': '0.8,3.9 2.7,2.3 4,0.6* 3.8,8 3.9,16.2',
  '2': '1,3.9 3,0.9 6.3,1 7.7,4 6.1,8.4 3.1,12.6 0.8,15.9* 4.4,15.9 8.8,15.5',
  '3': '1,2.1 4.1,0.5 7.2,2 6.9,5.6 3.5,7.6* 7.2,8.8 8.2,12.4 5.5,16 0.9,14.9',
  '4': '5.6,0.6 3.3,5.6 0.6,10.9* 4.6,10.8 9.1,10.5 | 6.8,6 6.6,11 6.8,16.2',
  '5': '7.9,0.8 4.9,0.9 2.3,1* 1.9,4 1.7,7.2* 4.9,6.2 8,8.4 8,12.8 4.9,16 0.8,14.9',
  '6': '6.9,0.6 3.5,3.6 1.2,9 1.8,14.2 4.9,16.2 8,13.8 7.6,9.9 4.7,8.5 1.4,11.2',
  '7': '0.8,1.1 4.4,0.9 8.5,0.7* 5.8,8 3.8,16.2',
  '8': '6.9,2.3 4.4,0.5 1.9,2.6 3.1,6.2 6.7,9 8.2,12.6 5.6,16.1 2.1,15.2 1,12 3.3,8.2 6.7,5 6.9,2.3',
  '9': '7.7,3.5 4.9,0.6 1.7,2.6 1.4,6.4 4.3,8.6 7.5,5.8 7.9,3* 7.9,9 6.9,16.2',
  '.': '1,15.5 1.5,16',
  ',': '1.8,14.8 1.8,16.4 0.6,18.8',
  ':': '1.1,8.4 1.5,8.9 | 1,15.4 1.5,16',
  ';': '1.6,8.4 2,8.9 | 1.8,14.8 1.8,16.4 0.6,18.8',
  '!': '1.8,0.5 1.5,6 1.3,11.6 | 1.2,15.5 1.6,16',
  '?': '0.8,3.2 3.1,0.6 6.6,1.6 6.7,4.8 4.3,7.4 3.6,11.2 | 3.5,15.5 3.9,16',
  "'": '1.6,0.4 1.1,4.2',
  '"': '1.4,0.4 1.1,4 | 4.2,0.3 3.9,4',
  '-': '0.8,10.4 3,10.2 5.8,10',
  '–': '0.8,10.4 5,10.1 9.6,9.9',
  '—': '0.8,10.4 6,10.1 13,9.8',
  '(': '4.4,-0.6 1.8,4 1,9 2.1,14.6 4.6,18.4',
  ')': '1,-0.6 3.6,4 4.3,9 3.4,14.6 0.8,18.4',
  '[': '4.4,-0.4 1.4,-0.3* 1.2,9 1.3,18* 4.4,17.9',
  ']': '0.8,-0.4 3.9,-0.3* 3.8,9 3.9,18* 0.8,17.9',
  '/': '7,-0.4 3.8,8 0.4,17.6',
  '\\': '0.6,-0.4 3.8,8 7,17.6',
  '+': '0.8,10.6 4,10.4 7.6,10.2 | 4.3,6.8 4.2,10 4.3,14',
  '=': '0.8,8.8 4,8.6 7.8,8.5 | 0.8,12.8 4,12.6 7.9,12.4',
  '&': '9.6,16.2 5.6,11 2.5,5.6 2.9,1.6 5.5,0.8 6.6,3.4 4.3,6.8 1.2,10.6 1.7,14.8 4.9,16.2 7.9,13.4 9.4,9.6',
  '%': '10.6,0.6 6,8 1,16.2 | 3.4,1 1.2,2.2 1.1,5 3.2,6.2 5,4.6 4.9,2 3.2,1 | 9.2,10.4 7.2,11.6 7.1,14.6 9.2,15.9 11.2,14.4 11.1,11.6 9,10.4',
  '#': '4,1.6 3,8 2.2,15.2 | 8.2,1.4 7.2,8 6.4,15 | 0.8,5.8 5,5.5 9.8,5.2 | 0.4,11.4 5,11 9.2,10.7',
  $: '7.8,3.2 5,1.8 2.2,3.2 2,6 5,8.2 7.8,10.4 7.8,13.4 5,15 1.2,13.4 | 5.2,-0.6 5,8 4.8,17.6',
  '@': '8.4,6.6 6,5.6 4.2,8 4.6,11 7,11.2 8.6,8 8.8,6* 8.8,10.6 11,11 12.4,7.6 11,2.6 6.6,1 2.4,3.6 1,9 3,14 7.6,15.8 11.4,14.6',
  '*': '3.6,1.4 3.4,4.4 3.6,7.4 | 0.9,3 3.4,4.4 6.2,5.8 | 6.2,2.8 3.4,4.4 0.9,6.1',
  '<': '7.6,6 4,8.4 1,10.6* 4.2,12.6 7.8,14.8',
  '>': '1,6 4.6,8.2 7.8,10.3* 4.6,12.6 1,14.9',
  _: '0.2,18 5,17.9 10,17.8',
  '~': '0.8,10.8 2.8,8.9 5.2,10.2 7.4,11 9.2,9',
  '|': '1.3,-0.6 1.2,9 1.3,18',
  '^': '1,5 3.4,0.8* 6,4.8',
  '`': '0.8,0.4 2.4,3',
  '{': '4.8,-0.4 2.8,1.6 2.8,6.6 0.8,9* 2.8,11.4 2.8,16 4.8,18',
  '}': '0.8,-0.4 2.8,1.6 2.8,6.6 4.8,9* 2.8,11.4 2.8,16 0.8,18',
  '•': '1.6,9.6 2.4,9 3,10 2.2,10.9 1.5,10 2.4,9.6',
  '…': '1,15.5 1.5,16 | 5,15.5 5.5,16 | 9,15.5 9.5,16',
  '°': '2.8,0.6 1,2 1.4,4.2 3.4,4.6 4.6,2.8 2.8,0.6',
  '×': '1,7.4 4,10.4 7,13.6 | 7,7.2 4,10.4 0.9,13.8',
  '→': '0.8,10.4 6,10.2 12.4,10 | 8.8,6.8 12.6,10* 9,13.4',
  '←': '12.4,10.4 6,10.2 0.8,10 | 4.4,6.8 0.6,10* 4.2,13.4',
  '✓': '0.8,9.8 2.6,12.4 4,15.2* 6.6,8 10.6,1.4',
  '½': '0.8,2.4 2.4,0.6* 2.4,6.8 | 8.4,0.8 4.8,8 1.4,16 | 6.6,10 8.4,8.8 9.8,10.4 6.6,15.8* 10.4,15.6'
};

/** Accents, drawn over the plain letter. */
const MARKS: Record<string, string> = {
  '\u0300': '-1.6,-3.4 0.8,-1.2',
  '\u0301': '1.6,-3.6 -0.8,-1.2',
  '\u0302': '-2.2,-1.2 0,-3.4* 2.2,-1.2',
  '\u0303': '-2.6,-1.4 -0.8,-2.8 0.8,-1.8 2.6,-3',
  '\u0308': '-2,-2.4 -1.6,-1.9 | 1.6,-2.5 2,-2',
  '\u030a': '0,-3.6 -1.4,-2.2 0,-0.9 1.4,-2.2 0,-3.6',
  '\u030c': '-2.2,-3.2 0,-1.2* 2.2,-3.4',
  '\u0327': '0,16.4 1.2,18.2 -0.8,19.6'
};

const SAME: Record<string, string> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u201c': '"',
  '\u201d': '"',
  '\u2212': '-',
  '\u2011': '-',
  '\u00a0': ' ',
  '\t': ' '
};

type Stroke = number[];
type Glyph = { strokes: Stroke[]; w: number };

/** Runs a smooth line through the points, stopping at sharp corners. */
export function smooth(
  points: { x: number; y: number; sharp?: boolean }[],
  steps = 5
): Stroke {
  const out: Stroke = [];
  if (points.length < 3) {
    for (const p of points) out.push(p.x, p.y);
    return out;
  }
  for (let i = 0; i < points.length - 1; i++) {
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p0 = p1.sharp || i === 0 ? p1 : points[i - 1]!;
    const p3 = p2.sharp || i === points.length - 2 ? p2 : points[i + 2]!;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const a = 2 * t ** 3 - 3 * t ** 2 + 1;
      const b = t ** 3 - 2 * t ** 2 + t;
      const c = -2 * t ** 3 + 3 * t ** 2;
      const d = t ** 3 - t ** 2;
      out.push(
        a * p1.x + b * (p2.x - p0.x) * 0.5 + c * p2.x + d * (p3.x - p1.x) * 0.5,
        a * p1.y + b * (p2.y - p0.y) * 0.5 + c * p2.y + d * (p3.y - p1.y) * 0.5
      );
    }
  }
  const last = points[points.length - 1]!;
  out.push(last.x, last.y);
  return out;
}

export function parseStrokes(source: string, steps?: number): Stroke[] {
  return source.split('|').map((part) =>
    smooth(
      part
        .trim()
        .split(/\s+/)
        .map((token) => {
          const [x, y] = token.replace('*', '').split(',').map(Number);
          return { x: x!, y: y!, sharp: token.endsWith('*') };
        }),
      steps
    )
  );
}

const glyphs = new Map<string, Glyph | null>();

function glyph(char: string): Glyph | null {
  const known = glyphs.get(char);
  if (known !== undefined) return known;
  let made: Glyph | null = null;
  const [base = '', ...marks] = char.normalize('NFD');
  const source = LETTERS[SAME[base] ?? base];
  if (source && marks.every((mark) => MARKS[mark])) {
    const strokes = parseStrokes(source, 4);
    const w =
      Math.max(...strokes.flatMap((s) => s.filter((_, i) => i % 2 === 0))) +
      2.1;
    const small = base === base.toLowerCase() && !'bdfhklt'.includes(base);
    for (const mark of marks)
      for (const stroke of parseStrokes(MARKS[mark]!, 3)) {
        const top = mark === '\u0327' ? 0 : small ? 5.4 : 0;
        strokes.push(
          stroke.map((v, i) => (i % 2 ? v + top : v + (w - 1) / 2))
        );
      }
    made = { strokes, w };
  }
  glyphs.set(char, made);
  return made;
}

/** Board units for each lettering size. */
export const TYPE: Record<
  Size,
  { scale: number; nib: number; line: number; wrap: number }
> = {
  s: { scale: 0.66, nib: 1.7, line: 18.5, wrap: 230 },
  m: { scale: 0.92, nib: 2.35, line: 25.5, wrap: 300 },
  l: { scale: 1.6, nib: 3.9, line: 42, wrap: 520 },
  xl: { scale: 2.8, nib: 6.4, line: 72, wrap: 1100 }
};

const SPACE = 6.2;

/** Characters outside the drawn alphabet use a plain system font. */
export type Typed = { char: string; x: number; y: number; size: number };
export type Laid = {
  lines: { text: string; start: number; w: number; xs: number[] }[];
  w: number;
  h: number;
};

function advance(char: string): number {
  if (char === ' ' || SAME[char] === ' ') return SPACE;
  const drawn = glyph(char);
  if (drawn) return drawn.w;
  return char.codePointAt(0)! > 0x2e7f ? 19 : 11;
}

const laidOut = new Map<string, Laid>();

export function layout(text: string, size: Size, wrap?: number | null): Laid {
  const { scale, line, wrap: usual } = TYPE[size];
  const max = (wrap ?? usual) / scale;
  const key = `${size}|${wrap ?? ''}|${text}`;
  const known = laidOut.get(key);
  if (known) return known;
  const lines: Laid['lines'] = [];
  let offset = 0;
  for (const paragraph of text.split('\n')) {
    let start = 0;
    let chars: string[] = [];
    let xs = [0];
    const flush = (to: number) => {
      lines.push({
        text: chars.slice(0, to).join(''),
        start: offset + start,
        w: xs[to]! * scale,
        xs: xs.slice(0, to + 1).map((x) => x * scale)
      });
    };
    let lastBreak = -1;
    const all = Array.from(paragraph);
    for (let i = 0; i < all.length; i++) {
      const char = all[i]!;
      chars.push(char);
      xs.push(xs[xs.length - 1]! + advance(char));
      if (char === ' ') lastBreak = chars.length;
      else if (xs[xs.length - 1]! > max && chars.length > 1) {
        const cut = lastBreak > 0 ? lastBreak : chars.length - 1;
        flush(cut);
        start += chars.slice(0, cut).join('').length;
        const rest = chars.slice(cut);
        chars = [];
        xs = [0];
        for (const c of rest) {
          chars.push(c);
          xs.push(xs[xs.length - 1]! + advance(c));
        }
        lastBreak = -1;
      }
    }
    flush(chars.length);
    offset += paragraph.length + 1;
  }
  const made = {
    lines,
    w: Math.max(...lines.map((l) => l.w), 0),
    h: lines.length * line
  };
  if (laidOut.size > 6000) laidOut.clear();
  laidOut.set(key, made);
  return made;
}

/**
 * Turns text into pen strokes. Each stroke is x, y, width (0-100), dryness
 * (0-100) for every point, like ink drawn by hand.
 */
export function write(
  text: string,
  size: Size,
  seed: string,
  wrap?: number | null
): { strokes: number[][]; typed: Typed[]; laid: Laid } {
  const laid = layout(text, size, wrap);
  const { scale, line } = TYPE[size];
  const strokes: number[][] = [];
  const typed: Typed[] = [];
  laid.lines.forEach((row, r) => {
    // A hand never keeps a perfectly level line.
    const slope = (hash(seed, r * 7 + 1) - 0.5) * 0.02;
    const chars = Array.from(row.text);
    chars.forEach((char, i) => {
      if (char === ' ' || SAME[char] === ' ') return;
      const x0 = row.xs[i]!;
      const y0 = r * line + 2.6 * scale + x0 * slope;
      const drawn = glyph(char);
      if (!drawn) {
        typed.push({ char, x: x0, y: y0 + 16 * scale, size: 19 * scale });
        return;
      }
      const salt = r * 997 + i * 31;
      const a = hash(seed, salt);
      const b = hash(seed, salt + 1);
      const c = hash(seed, salt + 2);
      const d = hash(seed, salt + 3);
      const tilt = (a - 0.5) * 0.1 + 0.045;
      const stretch = 0.95 + b * 0.1;
      const tall = 0.955 + d * 0.09;
      const drop = (c - 0.5) * 1.1;
      const bow = (b - 0.5) * 0.9;
      drawn.strokes.forEach((points, s) => {
        const out: number[] = [];
        const count = points.length / 2;
        const press = 80 + hash(seed, salt + s + 9) * 20;
        const quick = hash(seed, salt + s + 17) * 34;
        for (let p = 0; p < count; p++) {
          const gx = points[p * 2]!;
          const gy = points[p * 2 + 1]!;
          const t = count > 1 ? p / (count - 1) : 0;
          const wander = Math.sin(t * 3 + a * 6) * bow * 0.5;
          out.push(
            x0 + (gx * stretch + (16 - gy) * tilt + wander) * scale,
            y0 + (16 - (16 - gy) * tall + drop + wander * 0.4) * scale,
            press * (0.9 + 0.12 * Math.sin(t * 5 + b * 5)),
            quick * t
          );
        }
        strokes.push(out);
      });
    });
  });
  return { strokes, typed, laid };
}
