import type { Ink } from '../config';

export type { Ink };
export type Kind =
  'ink' | 'note' | 'arrow' | 'magnet' | 'photo' | 'frame' | 'meta';
export type Size = 's' | 'm' | 'l' | 'xl';
export type Shape = 'none' | 'box' | 'oval';
export type TidyKind = 'map' | 'columns' | 'timeline';

/** One end of an arrow: a place, and the thing it is attached to, if any. */
export type End = { x: number; y: number; id?: string };

/**
 * A resting place: [x, y, rotation, w, h], or for arrows [x1, y1, 0, x2, y2].
 */
export type Place = [number, number, number, number, number];

export type Item = {
  id: string;
  kind: Kind;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Degrees, around the middle. */
  rot: number;
  z: number;
  ink: Ink;
  size: Size;
  /** Note text, frame name, photo description, or what a drawing shows. */
  text: string;
  shape?: Shape;
  /** Width where a note's lines wrap. */
  wrap?: number | null;
  /** Crossed out, but still there. */
  struck?: boolean;
  /** Ink: x, y, width (0-100), and dryness (0-100) for each point. */
  pts?: number[];
  /** Outline parent. Missing or null: worked out by the rules. Empty: top level. */
  parent?: string | null;
  ord?: number | null;
  /** Draw a branch line to the parent. */
  link?: boolean;
  /** On the first thing of a map that arranges itself while it grows. */
  auto?: boolean;
  from?: End;
  to?: End;
  head?: boolean;
  bend?: number;
  src?: string;
  /** Magnet number: its stop in a walk through. */
  stop?: number;
  /** Set while tidied: where it was, and where tidying puts it. */
  home?: { mess: Place; tidy: Place } | null;
  /** Erased. The smudge shows until it fades; `clear` removes it at once. */
  gone?: { at: number; dx?: number; dy?: number; clear?: boolean } | null;
  /** Part of a starting board's filled example. */
  ex?: boolean;
  /** Board details only: how far along the last tidy is. */
  tidy?: TidyState | null;
};

export type TidyState = {
  kind: TidyKind;
  t: number;
  /** The timeline's drawn line: x1, y, x2. */
  axis?: [number, number, number];
};

export type Rect = { x: number; y: number; w: number; h: number };
export type Point = { x: number; y: number };

export const META_ID = 'board';
export const isLive = (item: Item) => !item.gone && item.kind !== 'meta';
