import { DatabaseSync } from 'node:sqlite';
import { drizzle } from 'drizzle-orm/node-sqlite';
import { migrate } from 'drizzle-orm/node-sqlite/migrator';
import { beforeEach, describe, expect, it } from 'vitest';
import { Doc } from '~/board/doc';
import { structure } from '~/board/structure';
import { outlineText } from '~/board/outline';
import { user } from '~/db/schema';
import {
  admitPhoto,
  boardsOf,
  claim,
  findPhoto,
  invite,
  linksOf,
  news,
  open,
  photoKind,
  recordPhoto,
  removeBoard,
  save,
  setLink,
  spendEmail,
  type Database,
  type Door,
  type Me
} from '~/server/boards.server';
import { metaItem } from '~/board/file';
import { mess, note } from './helpers';

let db: Database;
const BOARD = 'board-of-ana-00001';
const ana = { id: 'ana', emailVerified: true };
const meet = (id: string): Me => ({ id, secret: `secret-of-${id}-123456`, name: id });

beforeEach(async () => {
  const client = new DatabaseSync(':memory:');
  client.exec('PRAGMA foreign_keys = ON');
  const plain = drizzle({ client });
  await migrate(plain, { migrationsFolder: 'drizzle' });
  db = plain as unknown as Database;
  for (const id of ['ana', 'ben'])
    await db.insert(user).values({ id, name: id, email: `${id}@example.com`, emailVerified: true });
  await claim(db, { id: BOARD, title: 'Plans' }, 'ana');
});

/** A browser with its own copy of the board, which can go offline. */
class Browser {
  doc: Doc;
  since = 0;
  online = true;
  constructor(readonly id: string, readonly door: Door, readonly userId: string | null = null) {
    this.doc = new Doc(id);
    this.doc.synced = true;
  }
  async sync() {
    if (!this.online) return;
    const ops = [...this.doc.pending];
    const wire = JSON.parse(JSON.stringify(ops));
    const got = ops.length
      ? await save(db, { door: this.door, me: meet(this.id), batch: crypto.randomUUID(), ops: wire, since: this.since }, this.userId)
      : await news(db, { door: this.door, me: meet(this.id), since: this.since }, this.userId);
    const answer = JSON.parse(JSON.stringify(got)) as typeof got;
    if (answer.all) {
      this.doc.pending.splice(0, ops.length);
      this.doc.replace(answer.all);
    } else this.doc.receive(answer.patches, ops.length);
    this.since = answer.seq;
  }
  view = () => outlineText(structure(this.doc.live()));
}
const settle = async (...browsers: Browser[]) => {
  for (let i = 0; i < 3; i++) for (const b of browsers) await b.sync();
};
const plain = (doc: Doc) =>
  doc.all().map((i) => JSON.stringify(Object.fromEntries(Object.entries(i).filter(([, v]) => v !== null && v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))))).sort();

async function pair() {
  const links = await setLink(db, { board: BOARD, role: 'edit', to: 'on' }, 'ana');
  const a = new Browser('ana-browser', { board: BOARD }, 'ana');
  const b = new Browser('ben-browser', { token: links.edit! });
  a.doc.change(() => {
    a.doc.add(metaItem('Plans'));
    a.doc.add(note('n1', 0, 0, 'Boxes'));
    a.doc.add(note('n2', 0, 300, 'Truck'));
  });
  await settle(a, b);
  return { a, b, token: links.edit! };
}

describe('2 people on 1 board', () => {
  it('different things never undo each other', async () => {
    const { a, b } = await pair();
    b.online = false;
    a.doc.set('n1', { x: 500 });
    b.doc.set('n2', { y: 900 });
    b.doc.set('n1', { ink: 'red' });
    await a.sync();
    b.online = true;
    await settle(a, b);
    for (const { doc } of [a, b]) {
      expect(doc.get('n1')).toMatchObject({ x: 500, ink: 'red', text: 'Boxes' });
      expect(doc.get('n2')).toMatchObject({ y: 900 });
    }
    expect(plain(a.doc)).toEqual(plain(b.doc));
  });

  it('for the same thing, the last move wins, even when it arrives first', async () => {
    const { a, b } = await pair();
    b.online = false;
    b.doc.set('n1', { x: 111 });
    await new Promise((r) => setTimeout(r, 5));
    a.doc.set('n1', { x: 222 });
    await a.sync();
    b.online = true;
    await settle(a, b);
    expect(a.doc.get('n1')!.x).toBe(222);
    expect(b.doc.get('n1')!.x).toBe(222);
  });

  it('text keeps both versions, and typing on updates only one', async () => {
    const { a, b } = await pair();
    b.online = false;
    a.doc.set('n1', { text: 'Boxes from Ana' });
    b.doc.set('n1', { text: 'Crates' });
    await a.sync();
    b.online = true;
    await settle(a, b);
    expect(a.doc.get('n1')!.text).toBe('Boxes from Ana\nCrates');
    expect(b.doc.get('n1')!.text).toBe('Boxes from Ana\nCrates');
  });

  it('work without a connection joins later, and both end up the same', async () => {
    for (let round = 0; round < 6; round++) {
      const { a, b } = await pair();
      b.online = false;
      for (let i = 0; i < 40; i++) {
        const who = i % 2 ? a : b;
        const live = who.doc.live().filter((x) => x.kind === 'note');
        const target = live[(i * 7 + round) % live.length]!;
        if (i % 5 === 0) who.doc.add(note(`${who.id}-${round}-${i}`, i * 50, round * 90, `thing ${i}`));
        else if (i % 5 === 1) who.doc.set(target.id, { x: i * 13, y: i * 7 });
        else if (i % 5 === 2) who.doc.set(target.id, { text: `${target.text} ${who.id[0]}${i}` });
        else if (i % 5 === 3) who.doc.undo();
        else who.doc.wipe([target.id]);
        if (i % 3 === 0) await who.sync();
      }
      b.online = true;
      await settle(a, b);
      expect(plain(a.doc)).toEqual(plain(b.doc));
      expect(a.view()).toBe(b.view());
      const late = new Browser('late-browser', b.door);
      await late.sync();
      expect(plain(late.doc)).toEqual(plain(a.doc));
    }
  });

  it('undo takes back only the person’s own changes', async () => {
    const { a, b } = await pair();
    a.doc.set('n1', { x: 10 });
    await settle(a, b);
    b.doc.set('n1', { x: 20 });
    b.doc.set('n2', { x: 30 });
    await settle(a, b);
    a.doc.undo();
    await settle(a, b);
    expect(b.doc.get('n1')!.x).toBe(20);
    b.doc.undo();
    b.doc.undo();
    await settle(a, b);
    expect(a.doc.get('n2')!.x).toBe(0);
    expect(a.doc.get('n1')!.x).toBe(10);
  });

  it('a repeated request counts once, and requests at once all count', async () => {
    const { a, token } = await pair();
    const send = (batch: string, id: string) =>
      save(db, { door: { token }, me: meet('ben-browser'), batch, ops: [{ id, at: Date.now(), set: note(id, 0, 0, id) }], since: 0 }, null);
    await send('same-batch-1', 'once');
    const again = await send('same-batch-1', 'twice');
    expect(again.all!.some((r) => r.item.id === 'twice')).toBe(false);
    await a.sync();
    expect(a.doc.get('once')).toBeTruthy();
  });
});

describe('who can do what', () => {
  it('a look-only link can’t change anything through any function', async () => {
    const { a } = await pair();
    const { look } = await setLink(db, { board: BOARD, role: 'look', to: 'on' }, 'ana');
    const door = { token: look! };
    const before = JSON.stringify((await news(db, { door, since: 0 }, null)).all);
    const me = meet('looker-browser');
    for (const who of [null, 'ben']) {
      await expect(save(db, { door, me, batch: 'look-batch-1', ops: [{ id: 'n1', at: Date.now(), set: { x: 9 } }], since: 0 }, who)).rejects.toMatchObject({ code: 'look-only' });
      await expect(admitPhoto(db, door, new Uint8Array(64), who)).rejects.toMatchObject({ code: 'look-only' });
      await expect(open(db, door, who, 'edit')).rejects.toMatchObject({ code: 'look-only' });
      await expect(open(db, door, who, 'owner')).rejects.toMatchObject({ code: 'outside' });
      await expect(setLink(db, { board: BOARD, role: 'edit', to: 'new' }, who)).rejects.toMatchObject({ code: 'outside' });
      await expect(linksOf(db, BOARD, who)).rejects.toMatchObject({ code: 'outside' });
      await expect(removeBoard(db, BOARD, who)).rejects.toMatchObject({ code: 'outside' });
      await expect(invite(db, { board: BOARD, email: 'x@example.com', role: 'edit' }, who ? { id: who, emailVerified: true } : null)).rejects.toMatchObject({ code: 'outside' });
    }
    // Watching along is allowed, and changes nothing on the board.
    await news(db, { door, me, since: 0, trail: [[1, 2, 3]] }, null);
    expect(JSON.stringify((await news(db, { door, since: 0 }, null)).all)).toBe(before);
    await a.sync();
    expect(a.doc.get('n1')!.x).toBe(0);
  });

  it('a link that was turned off or replaced stops working at once', async () => {
    const { b, token } = await pair();
    const next = await setLink(db, { board: BOARD, role: 'edit', to: 'new' }, 'ana');
    expect(next.edit).toMatch(/^[0-9a-f]{32}$/);
    expect(next.edit).not.toBe(token);
    b.doc.set('n1', { x: 77 });
    await expect(b.sync()).rejects.toMatchObject({ code: 'outside' });
    await expect(news(db, { door: { token }, since: 0 }, null)).rejects.toMatchObject({ code: 'outside' });
    await expect(findPhoto(db, { token }, 'any', null)).rejects.toMatchObject({ code: 'outside' });
    await setLink(db, { board: BOARD, role: 'edit', to: 'off' }, 'ana');
    await expect(open(db, { token: next.edit! }, null)).rejects.toMatchObject({ code: 'outside' });
    expect(await linksOf(db, BOARD, 'ana')).toEqual({ look: null, edit: null });
    // People who came in by that link are no longer shown.
    expect((await news(db, { door: { board: BOARD }, since: 0 }, 'ana')).people.map((p) => p.id)).toEqual(['ana-browser']);
  });

  it('everyone outside a board learns nothing', async () => {
    await pair();
    const answers = new Set<string>();
    const doors: Door[] = [
      { board: BOARD },
      { board: 'no-such-board-000001' },
      { token: '0'.repeat(32) },
      { token: 'broken' },
      { token: "' or 1=1 --" },
      {}
    ];
    for (const door of doors)
      for (const who of [null, 'ben'])
        for (const run of [
          () => news(db, { door, since: 0 }, who),
          () => news(db, { door, me: meet('stranger-1'), since: 0 }, who),
          () => save(db, { door, me: meet('stranger-1'), batch: 'outside-batch', ops: [], since: 0 }, who),
          () => findPhoto(db, door, 'x', who),
          () => admitPhoto(db, door, new Uint8Array(64), who),
          () => linksOf(db, door.board ?? '', who),
          () => removeBoard(db, door.board ?? '', who)
        ])
          answers.add(await run().then(() => 'let in', (e: Error & { code?: string }) => `${e.code}: ${e.message}`));
    expect([...answers]).toEqual(['outside: This board isn’t here, or its link was turned off.']);
    expect(await boardsOf(db, 'ben')).toEqual([]);
  });

  it('nobody can act as another browser', async () => {
    const { token } = await pair();
    await expect(news(db, { door: { token }, me: { id: 'ana-browser', secret: 'a-guess-that-is-long' }, since: 0 }, null)).rejects.toMatchObject({ code: 'invalid' });
  });

  it('broken and hostile changes never reach the board', async () => {
    const { a, token } = await pair();
    const ops = [
      { id: 'bad1', at: 1, set: { kind: 'ink' } },
      { id: 'bad2', at: 1, set: { kind: 'photo', src: 'https://evil.example/x.png' } },
      { id: 'n1', at: Date.now(), set: { kind: 'ink', __proto__: { x: 1 }, x: Infinity, onclick: 'alert(1)' } },
      { id: '../../x', at: 1, set: { kind: 'note' } },
      { id: 'late', at: Date.now() + 9e9, set: { kind: 'note', text: 'from the future' } },
      null
    ];
    await save(db, { door: { token }, me: meet('ben-browser'), batch: 'hostile-batch', ops, since: 0 }, null);
    await a.sync();
    expect(a.doc.get('bad1')).toBeUndefined();
    expect(a.doc.get('bad2')).toBeUndefined();
    expect(a.doc.get('n1')).toMatchObject({ kind: 'note', x: 0 });
    a.doc.set('late', { x: 5 });
    await new Promise((r) => setTimeout(r, 5));
    await a.sync();
    expect(a.doc.recs.get('late')!.v.t![0]).toBeLessThan(Date.now() + 6000);
  });
});

describe('accounts, photos, and emails', () => {
  it('signing up keeps every board from the browser', async () => {
    const local = Array.from({ length: 5 }, (_, i) => ({ id: `local-board-0000${i}`, items: [metaItem(`Board ${i}`), ...mess((i + 1) / 7, 60)] }));
    const move = async () => {
      for (const { id, items } of local) {
        const title = items[0]!.text;
        await claim(db, { id, title }, 'ben');
        const ops = items.map((item) => ({ id: item.id, at: 1, set: item }));
        await save(db, { door: { board: id }, me: meet('ben-browser'), batch: `claim-${id}`, ops: JSON.parse(JSON.stringify(ops)), since: 0 }, 'ben');
      }
    };
    await move();
    // Signing in again, or a lost answer, repeats this without harm.
    await move();
    const boards = await boardsOf(db, 'ben');
    expect(boards.map((b) => b.title).sort()).toEqual(local.map((l) => l.items[0]!.text).sort());
    for (const { id, title, things } of boards) {
      const { items } = local.find((l) => l.id === id)!;
      expect(things, title).toBe(items.filter((i) => i.kind !== 'meta' && !i.gone).length);
    }
    for (const { id, items } of local) {
      const got = await news(db, { door: { board: id }, since: 0 }, 'ben');
      expect(got.all!.length).toBe(items.length);
      for (const { item } of got.all!) {
        const was = items.find((i) => i.id === item.id)!;
        expect(item).toMatchObject({ kind: was.kind, x: was.x, y: was.y, text: was.text });
        if (was.pts) expect(item.pts).toEqual(was.pts);
      }
    }
    // Someone else's board can't be claimed by its ID.
    await expect(claim(db, { id: local[0]!.id, title: 'Mine now' }, 'ana')).rejects.toMatchObject({ code: 'outside' });
  });

  it('photos stay with their board', async () => {
    const webp = new Uint8Array(64);
    webp.set(new TextEncoder().encode('RIFF'), 0);
    webp.set(new TextEncoder().encode('WEBPVP8 '), 8);
    webp[16] = 44;
    expect(photoKind(webp)).toEqual({ type: 'image/webp', tagged: false });
    const tagged = webp.slice();
    tagged.set(new TextEncoder().encode('EXIF'), 12);
    await expect(admitPhoto(db, { board: BOARD }, tagged, 'ana')).rejects.toMatchObject({ code: 'invalid' });
    await expect(admitPhoto(db, { board: BOARD }, new Uint8Array(11 * 1024 * 1024), 'ana')).rejects.toMatchObject({ code: 'limit' });
    const admitted = await admitPhoto(db, { board: BOARD }, webp, 'ana');
    await recordPhoto(db, { ...admitted, bytes: webp.length }, 'ana');
    expect(await findPhoto(db, { board: BOARD }, admitted.id, 'ana')).toMatchObject({ contentType: 'image/webp' });
    await claim(db, { id: 'board-of-ben-00001', title: 'Other' }, 'ben');
    await expect(findPhoto(db, { board: 'board-of-ben-00001' }, admitted.id, 'ben')).rejects.toMatchObject({ code: 'outside' });
    expect(await removeBoard(db, BOARD, 'ana')).toEqual([admitted.storageKey]);
  });

  it('sends at most the day’s emails, even at once', async () => {
    const results = await Promise.allSettled(Array.from({ length: 70 }, () => spendEmail(db)));
    expect(results.filter((r) => r.status === 'fulfilled').length).toBe(60);
    await expect(invite(db, { board: BOARD, email: 'cy@example.com', role: 'look' }, ana)).rejects.toMatchObject({ code: 'limit' });
  });

  it('invites only from the owner, with a confirmed address', async () => {
    await expect(invite(db, { board: BOARD, email: 'cy@example.com', role: 'edit' }, { id: 'ana', emailVerified: false })).rejects.toMatchObject({ code: 'invalid' });
    await expect(invite(db, { board: BOARD, email: 'a@b.com, c@d.com', role: 'edit' }, ana)).rejects.toMatchObject({ code: 'invalid' });
    const sent = await invite(db, { board: BOARD, email: 'Cy@Example.com', role: 'look' }, ana);
    expect(sent.email).toBe('cy@example.com');
    expect((await open(db, { token: sent.token }, null)).role).toBe('look');
    for (let i = 0; i < 9; i++) await invite(db, { board: BOARD, email: `p${i}@example.com`, role: 'look' }, ana);
    await expect(invite(db, { board: BOARD, email: 'one@example.com', role: 'look' }, ana)).rejects.toMatchObject({ code: 'limit' });
  });
});
