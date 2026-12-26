import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { DatabaseSync } from 'node:sqlite';
import { drizzle } from 'drizzle-orm/node-sqlite';
import { migrate } from 'drizzle-orm/node-sqlite/migrator';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { samples, welcome } from '~/board/content';
import { user } from '~/db/schema';
import { backSearch, shareSearch } from '~/lib/back-to-share';
import * as server from '~/server/boards.server';
import { note } from './helpers';

/** The real server rules, on a database in memory, as whoever is signed in. */
const now = vi.hoisted(() => ({ db: null as unknown, userId: null as string | null, online: true, during: null as (() => Promise<void>) | null }));
vi.mock('~/lib/boards.functions', () => {
  const answer = async (work: () => Promise<unknown>) => {
    if (!now.online) throw new Error('offline');
    try {
      return { ok: true, value: await work() };
    } catch (error) {
      if (error instanceof server.Refusal) return { ok: false, code: error.code, message: error.message };
      throw error;
    }
  };
  const db = () => now.db as server.Database;
  return {
    claimBoard: ({ data }: { data: { id: string; title: string } }) =>
      answer(async () => {
        const made = await server.claim(db(), data, now.userId);
        await now.during?.();
        return made;
      }),
    listBoards: () => answer(() => server.boardsOf(db(), now.userId)),
    getNews: ({ data }: { data: Parameters<typeof server.news>[1] }) => answer(async () => JSON.stringify(await server.news(db(), data, now.userId))),
    saveChanges: ({ data }: { data: Parameters<typeof server.save>[1] & { ops: string } }) =>
      answer(async () => JSON.stringify(await server.save(db(), { ...data, ops: JSON.parse(data.ops) }, now.userId))),
    uploadPhoto: () => answer(async () => ({ id: 'none' }))
  };
});

let library: typeof import('~/board/library');
let shelf: typeof import('~/board/shelf');
beforeEach(async () => {
  const client = new DatabaseSync(':memory:');
  client.exec('PRAGMA foreign_keys = ON');
  const plain = drizzle({ client });
  await migrate(plain, { migrationsFolder: 'drizzle' });
  for (const id of ['ana', 'ben']) await plain.insert(user).values({ id, name: id, email: `${id}@example.com`, emailVerified: true });
  Object.assign(now, { db: plain, userId: null, online: true, during: null });
  // A new browser: an empty IndexedDB, and modules that haven't opened it yet.
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  library = await import('~/board/library');
  shelf = await import('~/board/shelf');
});

const openFirst = () => library.openContent('first', welcome(false), now.userId);
/** Draws on the front page the way the board screen does. */
async function draw(text: string) {
  const record = await openFirst();
  const doc = library.docFrom(record);
  record.touched = true;
  doc.add(note(text.replaceAll(' ', '-'), 10, 10, text));
  await library.store(doc, record);
  return { record, doc };
}
const words = (record: { recs: { item: { text: string } }[] }) => record.recs.map((r) => r.item.text);

describe('sharing from a board that is only in this browser', () => {
  it('moves the board with everything on it, even what was drawn while the server answered', async () => {
    const { record, doc } = await draw('my stroke');
    now.userId = 'ana';
    now.during = async () => void doc.add(note('late', 50, 50, 'late stroke'));
    const moved = await library.adopt(record, 'ana', () => library.snapshot(doc, record));
    expect(moved.home).toBe('account');
    expect(words(moved)).toEqual(expect.arrayContaining(['my stroke', 'late stroke']));
    expect(moved.pending.length).toBe(moved.recs.length);
    // Its own address opens the same thing.
    expect(words(await library.openBoard(moved.id, 'ana'))).toContain('late stroke');
  });

  it('moves the untouched first board and a sample too', async () => {
    now.userId = 'ana';
    const sample = samples[0]!;
    for (const record of [await openFirst(), await library.openContent(`sample-${sample.slug}`, sample, 'ana')]) {
      const moved = await library.adopt(record, 'ana');
      expect(moved.id).not.toBe(record.id);
      expect(moved.recs.length).toBe(record.recs.length);
    }
    expect(await server.boardsOf(now.db as server.Database, 'ana')).toHaveLength(2);
  });

  it('keeps the board here when the server can’t be reached', async () => {
    const { record, doc } = await draw('my stroke');
    now.userId = 'ana';
    now.online = false;
    await expect(library.adopt(record, 'ana')).rejects.toThrow('no connection');
    doc.add(note('more', 80, 80, 'more'));
    await library.store(doc, record);
    expect(words(await openFirst())).toEqual(expect.arrayContaining(['my stroke', 'more']));
  });

  it('makes 1 board when 2 tabs move it', async () => {
    const { record } = await draw('my stroke');
    const other = await openFirst();
    now.userId = 'ana';
    const one = await library.adopt(record, 'ana');
    const two = await library.adopt(other, 'ana');
    expect(two.id).toBe(one.id);
    expect(await server.boardsOf(now.db as server.Database, 'ana')).toHaveLength(1);
  });

  it('comes back only to a board, never to another site', () => {
    for (const board of ['/', '/b/abc_-1', '/samples/duluth']) expect(backSearch({ board })).toEqual({ board });
    for (const board of ['//evil.example', 'https://evil.example', '/boards', '/b/x/../..', 3]) expect(backSearch({ board })).toEqual({});
    expect(shareSearch({ share: 'open' })).toEqual({ share: 'open' });
    expect(shareSearch({ share: 'yes' })).toEqual({});
  });
});

describe('after a board became part of the account', () => {
  it('names it, and the front page still shows the drawing', async () => {
    await draw('my stroke');
    now.userId = 'ana';
    const { moved, waiting } = await library.moveIn('ana');
    expect(waiting).toBe(0);
    expect(moved).toHaveLength(1);
    const front = await openFirst();
    expect(front.id).toBe(moved[0]!.id);
    expect(words(front)).toContain('my stroke');
    expect(await library.newsOfMove('first', 'ana')).toEqual({ to: front.id, signedIn: true });
    expect(await library.newsOfMove('first', 'ana')).toBeNull();
  });

  it('tells an open page, which must not write the old copy back', async () => {
    const { record, doc } = await draw('my stroke');
    let heard = 0;
    library.onMoved(record, () => heard++);
    now.userId = 'ana';
    await library.moveIn('ana');
    expect(heard).toBe(1);
    doc.add(note('late', 50, 50, 'late'));
    await library.store(doc, record);
    expect(await shelf.readMoved('first')).toBeDefined();
    expect((await library.moveIn('ana')).moved).toHaveLength(0);
  });

  it('says where it is after signing out, and shows it to nobody else', async () => {
    await draw('my stroke');
    now.userId = 'ana';
    await library.moveIn('ana');
    await library.moveOut();
    now.userId = null;
    expect(words(await openFirst())).not.toContain('my stroke');
    expect(await library.newsOfMove('first', null)).toMatchObject({ signedIn: false });
    now.userId = 'ben';
    expect(words(await openFirst())).not.toContain('my stroke');
    expect(await library.newsOfMove('first', 'ben')).toBeNull();
    // Back in the account, on this browser with no copy left.
    now.userId = 'ana';
    expect(words(await openFirst())).toContain('my stroke');
  });

  it('starts fresh when the board is deleted or started over', async () => {
    await draw('my stroke');
    now.userId = 'ana';
    const { moved } = await library.moveIn('ana');
    await library.letGo('first');
    expect(words(await openFirst())).not.toContain('my stroke');
    expect(words(await library.openBoard(moved[0]!.id, 'ana'))).toContain('my stroke');

    const again = await draw('second');
    const next = await library.adopt(again.record, 'ana');
    await server.removeBoard(now.db as server.Database, next.id, 'ana');
    await shelf.dropBoard(next.id);
    expect((await openFirst()).home).toBe('here');
  });
});
