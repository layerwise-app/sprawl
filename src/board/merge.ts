/**
 * How 2 people's changes come together. The same code runs in the browser and
 * on the server.
 *
 * A change names only the fields it touches, in small groups. Changes to
 * different groups never affect each other. In the same group the last change
 * wins, except text, where both versions are kept.
 */
import { fitNote } from './ink';
import type { Item } from './types';

export type Group = 'p' | 't' | 's' | 'l' | 'a' | 'g' | 'c';
/** When a group last changed, and who changed it. */
export type Stamp = [time: number, by: string];
export type Versions = Partial<Record<Group, Stamp>>;
export type Rec = { item: Item; v: Versions };
export type Op = {
  id: string;
  set: Partial<Item>;
  at: number;
  /** For text: what it said before this change. */
  base?: string;
};
/** What the server settled on; browsers apply it as is. */
export type Patch = { id: string; set: Partial<Item>; v: Versions };

const GROUP: Partial<Record<keyof Item, Group>> = {
  x: 'p',
  y: 'p',
  w: 'p',
  h: 'p',
  rot: 'p',
  wrap: 'p',
  home: 'p',
  text: 't',
  ink: 's',
  size: 's',
  shape: 's',
  struck: 's',
  z: 's',
  parent: 'l',
  ord: 'l',
  link: 'l',
  auto: 'l',
  from: 'a',
  to: 'a',
  head: 'a',
  bend: 'a',
  gone: 'g'
};
export const groupOf = (field: string): Group =>
  GROUP[field as keyof Item] ?? 'c';

const later = (a: Stamp, b: Stamp | undefined) =>
  !b || a[0] > b[0] || (a[0] === b[0] && a[1] >= b[1]);

/** Joins 2 versions of a text without losing either. */
export function mergeText(now: string, base: string, next: string): string {
  if (now === base || now === next) return next;
  if (next === base) return now;
  if (!now) return next;
  if (!next) return now;
  // Text that already holds both versions: update only this person's lines.
  if (base) {
    const at = `\n${now}\n`.indexOf(`\n${base}\n`);
    if (at >= 0) return now.slice(0, at) + next + now.slice(at + base.length);
  }
  if (`\n${now}\n`.includes(`\n${next}\n`)) return now;
  return `${now}\n${next}`;
}

/** Applies 1 change. Returns null when nothing in it was new. */
export function applyOp(
  rec: Rec | undefined,
  op: Op,
  by: string
): { rec: Rec; patch: Patch } | null {
  if (!rec && !op.set.kind) return null;
  const item = { ...rec?.item, id: op.id } as Item;
  const v: Versions = { ...rec?.v };
  const patch: Patch = { id: op.id, set: {}, v: {} };
  const stamp: Stamp = [op.at, by];
  const groups = new Set(Object.keys(op.set).map(groupOf));
  const wins = new Set<Group>();
  for (const group of groups) {
    if (group === 't' && rec) continue;
    if (later(stamp, v[group])) wins.add(group);
  }
  for (const [field, value] of Object.entries(op.set)) {
    if (!wins.has(groupOf(field))) continue;
    (item as Record<string, unknown>)[field] = value;
    (patch.set as Record<string, unknown>)[field] = value;
  }
  if (rec && op.set.text !== undefined) {
    const text = mergeText(rec.item.text, op.base ?? rec.item.text, op.set.text);
    if (text !== rec.item.text) {
      item.text = text;
      patch.set.text = text;
      wins.add('t');
    }
  }
  if (!wins.size) return null;
  for (const group of wins) {
    const old = v[group];
    v[group] = patch.v[group] = later(stamp, old) ? stamp : old!;
  }
  if (item.kind === 'note') fitNote(item);
  return { rec: { item, v }, patch };
}

/** Applies what the server settled on. */
export function applyPatch(rec: Rec | undefined, patch: Patch): Rec | null {
  if (!rec && !patch.set.kind) return null;
  const item = { ...rec?.item, ...patch.set, id: patch.id } as Item;
  if (item.kind === 'note') fitNote(item);
  return { item, v: { ...rec?.v, ...patch.v } };
}
