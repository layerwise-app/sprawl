/** The file a board can be saved to and opened from again. */
import { config } from '../config';
import { cleanItem, isPhotoSource } from './clean';
import type { Rec } from './merge';
import { META_ID, type Item } from './types';

export class FileProblem extends Error {}

export type BoardFile = {
  title: string;
  items: Item[];
  /** Photo source to a data: address. */
  photos: Record<string, string>;
};

const PHOTO = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;

export function writeFile(board: BoardFile): string {
  return JSON.stringify({ format: 'sprawl-board', version: 1, ...board });
}

export function readFile(text: string): BoardFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new FileProblem(
      'This file is damaged or isn’t a board. Export the board again and try that file.'
    );
  }
  const file = raw as Record<string, unknown> | null;
  if (typeof file !== 'object' || !file || file.format !== 'sprawl-board')
    throw new FileProblem(
      `This isn’t a ${config.name} board. Choose a file that ends in .sprawl.json.`
    );
  if (file.version !== 1)
    throw new FileProblem(
      `This board was saved by a newer version of ${config.name}.`
    );
  if (!Array.isArray(file.items))
    throw new FileProblem('This file has no board in it.');
  if (file.items.length > config.limits.itemsPerBoard)
    throw new FileProblem(
      `This board has more than ${config.limits.itemsPerBoard.toLocaleString('en-US')} things on it, which is the most a board can hold.`
    );
  const items = new Map<string, Item>();
  for (const entry of file.items) {
    const item = cleanItem(entry);
    if (item) items.set(item.id, item);
  }
  if (!items.size && file.items.length)
    throw new FileProblem('Nothing in this file could be read.');
  const photos: Record<string, string> = {};
  if (typeof file.photos === 'object' && file.photos)
    for (const [src, data] of Object.entries(file.photos))
      if (
        isPhotoSource(src) &&
        typeof data === 'string' &&
        data.length < config.limits.photoMegabytes * 1_400_000 &&
        PHOTO.test(data)
      )
        photos[src] = data;
  const title =
    typeof file.title === 'string' ? file.title.slice(0, 120) : 'Imported board';
  items.delete(META_ID);
  return { title, items: [...items.values()], photos };
}

export const metaItem = (title: string): Item => ({
  id: META_ID,
  kind: 'meta',
  x: 0,
  y: 0,
  w: 0,
  h: 0,
  rot: 0,
  z: 0,
  ink: 'black',
  size: 'm',
  text: title
});

export const asRecs = (items: Item[]): Rec[] =>
  items.map((item) => ({ item, v: {} }));
