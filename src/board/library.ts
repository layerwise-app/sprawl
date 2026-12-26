/** Opens, makes, and moves boards between this browser and an account. */
import { config } from '../config';
import { claimBoard, getNews, listBoards } from '../lib/boards.functions';
import type { News } from '../server/boards.server';
import { build, type BoardContent } from './content';
import { Doc, newId } from './doc';
import { asRecs, metaItem, type BoardFile } from './file';
import { isLive, type Item } from './types';
import {
  dropBoard,
  listCards,
  newBoardId,
  readBoard,
  writeBoard,
  writePhoto,
  type BoardRecord,
  type Card
} from './shelf';
import { ask, Closed, Sync } from './sync';

const newMe = () => ({ id: newId(), secret: newBoardId(), name: '' });

const blank = (id: string, title: string, items: Item[]): BoardRecord => ({
  id,
  title,
  updatedAt: Date.now(),
  things: items.filter(isLive).length,
  recs: asRecs([metaItem(title), ...items]),
  me: newMe(),
  home: 'here',
  since: 0,
  pending: [],
  settled: [],
  touched: false
});

/** Works even where a browser keeps nothing, such as some private windows. */
const kept = async <T>(work: Promise<T>): Promise<T | undefined> =>
  work.catch(() => undefined);

/** A board that came with the app, or this browser's own copy of it. */
export async function openContent(id: string, content: BoardContent): Promise<BoardRecord> {
  return (await kept(readBoard(id))) ?? blank(id, content.title, build(content));
}
export const freshContent = (id: string, content: BoardContent) =>
  blank(id, content.title, build(content));

export async function openBoard(id: string, userId: string | null): Promise<BoardRecord> {
  const local = await kept(readBoard(id));
  if (local && (local.home !== 'account' || local.userId === userId)) return local;
  if (!userId) throw new Closed('This board isn’t in this browser. If it’s in your account, sign in to open it.');
  const me = newMe();
  const news = await firstNews({ board: id });
  const record: BoardRecord = {
    ...blank(id, news.title, []),
    recs: news.all ?? [],
    me,
    home: 'account',
    userId,
    role: 'owner',
    since: news.seq,
    touched: true
  };
  await kept(writeBoard(record));
  return record;
}

export async function openLink(token: string): Promise<BoardRecord> {
  const id = `link-${token}`;
  const local = await kept(readBoard(id));
  const me = local?.me ?? newMe();
  let news: News;
  try {
    news = await firstNews({ token });
  } catch (error) {
    if (error instanceof Closed) {
      // The link is off: this browser forgets the board too.
      await kept(dropBoard(id));
      throw error;
    }
    if (local) return local;
    throw error;
  }
  if (local) return { ...local, role: news.role };
  return {
    ...blank(id, news.title, []),
    recs: news.all ?? [],
    me,
    home: 'link',
    token,
    role: news.role,
    since: news.seq,
    touched: true
  };
}
/** Reads a board without saying who is there; syncing does that. */
const firstNews = async (door: { board?: string; token?: string }) =>
  JSON.parse(await ask<string>(getNews({ data: { door, since: 0 } }))) as News;

export async function makeBoard(title: string, items: Item[] = [], userId?: string | null): Promise<BoardRecord> {
  const record = { ...blank(newBoardId(), title, items), touched: true };
  await writeBoard(record);
  return userId ? adopt(record, userId).catch(() => record) : record;
}

export async function makeFromFile(file: BoardFile, userId?: string | null): Promise<BoardRecord> {
  const sources = new Map<string, string>();
  for (const [src, data] of Object.entries(file.photos)) {
    if (src.startsWith('/')) continue;
    const blob = await (await fetch(data)).blob();
    const next = `local:${newId()}`;
    await writePhoto(next, blob);
    sources.set(src, next);
  }
  const items = file.items.map((item) =>
    item.src && sources.has(item.src) ? { ...item, src: sources.get(item.src)! } : item
  );
  return makeBoard(file.title, items, userId);
}

/**
 * Puts a board from this browser in an account. The board stays here until the
 * server has all of it, so nothing is lost if this stops halfway.
 */
export async function adopt(record: BoardRecord, userId: string): Promise<BoardRecord> {
  // Boards that came with the app share their ID with everyone's copy.
  const own = /^(first|sample-.*)$/.test(record.id) ? newBoardId() : record.id;
  const { id } = await ask(claimBoard({ data: { id: own, title: record.title } }));
  const at = Date.now();
  const next: BoardRecord = {
    ...record,
    id,
    home: 'account',
    userId,
    role: 'owner',
    since: 0,
    touched: true,
    pending: record.recs.map(({ item, v }) => ({
      id: item.id,
      at: Math.max(0, ...Object.values(v).map((s) => s[0])) || at,
      set: item
    })),
    settled: record.recs.map(({ item }) => [item.id, null])
  };
  await writeBoard(next);
  if (id !== record.id) await dropBoard(record.id);
  return next;
}

export function docFrom(record: BoardRecord): Doc {
  const doc = new Doc(record.me.id);
  for (const rec of record.recs) doc.load(rec);
  if (record.home !== 'here') {
    doc.resume(record.pending, record.settled);
    doc.synced = true;
  }
  doc.canEdit = record.role !== 'look';
  return doc;
}
export async function store(doc: Doc, record: BoardRecord) {
  const live = doc.live();
  Object.assign(record, {
    title: doc.title,
    updatedAt: Date.now(),
    things: live.length,
    recs: [...doc.recs.values()].filter(
      ({ item }) => !item.gone?.clear || Date.now() - item.gone.at < 3_600_000 || record.home !== 'here'
    ),
    ...doc.waiting()
  });
  await writeBoard(record);
}

/**
 * After signing in: every board made in this browser moves to the account.
 * Returns how many moved and how many still have to.
 */
export async function moveIn(userId: string): Promise<{ moved: number; left: number }> {
  let moved = 0;
  let left = 0;
  for (const card of await listCards()) {
    const mine = card.home === 'here' && card.touched;
    const unfinished = card.home === 'account' && card.userId === userId && card.waiting > 0;
    if (!mine && !unfinished) continue;
    try {
      let record = await readBoard(card.id);
      if (!record) continue;
      if (mine) record = await adopt(record, userId);
      const doc = docFrom(record);
      const sync = new Sync(doc, record);
      sync.signedIn = true;
      for (let i = 0; i < 200 && (doc.pending.length || i === 0); i++) {
        await sync.exchange();
        await store(doc, record);
      }
      if (doc.pending.length) left++;
      else moved++;
    } catch {
      left++;
    }
  }
  return { moved, left };
}

/** Before signing out: the account's boards leave this browser. */
export async function moveOut(): Promise<number> {
  let waiting = 0;
  for (const card of await listCards())
    if (card.home === 'account') {
      if (card.waiting) waiting++;
      else await dropBoard(card.id);
    }
  return waiting;
}

export type ListedBoard = {
  id: string;
  title: string;
  updatedAt: number;
  things: number;
  where: 'here' | 'account' | 'link';
  token?: string;
  shared: boolean;
  role?: string;
  waiting: number;
};
export async function allBoards(userId: string | null): Promise<{ list: ListedBoard[]; offline: boolean }> {
  const cards = (await kept(listCards())) ?? [];
  let offline = false;
  let remote: Awaited<ReturnType<typeof fetchBoards>> = [];
  if (userId)
    try {
      remote = await fetchBoards();
    } catch {
      offline = true;
    }
  const here = new Map(cards.map((c) => [c.id, c]));
  const list: ListedBoard[] = remote.map((b) => ({
    id: b.id,
    title: b.title,
    updatedAt: new Date(b.updatedAt).getTime(),
    things: here.get(b.id)?.waiting ? here.get(b.id)!.things : b.things,
    where: 'account',
    shared: b.shared > 0,
    waiting: here.get(b.id)?.waiting ?? 0
  }));
  const known = new Set(list.map((b) => b.id));
  for (const card of cards) {
    if (known.has(card.id) || !card.touched) continue;
    if (card.home === 'account' && (card.userId !== userId || !offline)) continue;
    list.push(fromCard(card));
  }
  list.sort((a, b) => b.updatedAt - a.updatedAt);
  return { list, offline };
}
const fetchBoards = () => ask(listBoards());
const fromCard = (card: Card): ListedBoard => ({
  id: card.id,
  title: card.title,
  updatedAt: card.updatedAt,
  things: card.things,
  where: card.home,
  token: card.token,
  role: card.role,
  shared: card.home === 'link',
  waiting: card.home === 'here' ? 0 : card.waiting
});

export const placeOfBoard = (board: { id: string; token?: string }) =>
  board.token
    ? `/s/${board.token}`
    : board.id === 'first'
      ? '/'
      : board.id.startsWith('sample-')
        ? `/samples/${board.id.slice(7)}`
        : `/b/${board.id}`;

export const isOn = (part: keyof typeof config.parts) => config.parts[part];
