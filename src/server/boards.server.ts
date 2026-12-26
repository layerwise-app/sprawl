/**
 * Everything the server does with boards. Each function starts by checking the
 * board and the link, on every request. The database is passed in, so tests
 * can run these rules without a server.
 */
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { cleanFields, cleanItem, cleanText, isId } from '~/board/clean';
import {
  applyOp,
  type Op,
  type Patch,
  type Rec,
  type Versions
} from '~/board/merge';
import { META_ID, type Item } from '~/board/types';
import { config, type Ink } from '~/config';
import type { db as d1 } from '~/db';
import {
  board,
  change,
  emailDay,
  invitation,
  item,
  link,
  photo,
  visitor
} from '~/db/schema';

export type Database = typeof d1;
type Statement = Parameters<Database['batch']>[0][number];

/** A message that is safe and useful to show to the person. */
export class Refusal extends Error {
  constructor(
    readonly code: 'outside' | 'look-only' | 'sign-in' | 'limit' | 'invalid',
    message: string
  ) {
    super(message);
  }
}

/**
 * The same answer for a board that never existed, one that belongs to someone
 * else, and a link that was turned off, so nobody outside learns which it is.
 */
export const outside = () =>
  new Refusal('outside', 'This board isn’t here, or its link was turned off.');

export type Role = 'owner' | 'edit' | 'look';
/** How a request says which board it means. */
export type Door = { board?: string; token?: string };
export type Me = { id: string; secret: string; name?: string };
export type Person = {
  id: string;
  name: string;
  ink: Ink;
  trail: [number, number, number][];
};
export type News = {
  seq: number;
  role: Role;
  title: string;
  /** Everything on the board, when the browser is too far behind. */
  all?: Rec[];
  patches: Patch[];
  people: Person[];
  now: number;
};
type Entry = { board: typeof board.$inferSelect; role: Role; linkId: string | null };

const INKS: Ink[] = ['black', 'blue', 'red', 'green'];
const HERE_MS = 40_000;
const CATCH_UP = 300;
const KEEP_CHANGES = 1000;
export const LIMIT_OPS = 3000;

export const newToken = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
const newRowId = () => crypto.randomUUID();
const isToken = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
const isBoardId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{16,40}$/.test(value);

async function hashOf(secret: string) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(secret)
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}

/** Runs statements together: all of them happen, or none. */
async function together(db: Database, statements: Statement[]) {
  if ('batch' in db && typeof db.batch === 'function') {
    await db.batch(statements as [Statement, ...Statement[]]);
    return;
  }
  // Tests use a plain SQLite database without D1's batch.
  const plain = db as Database;
  await plain.run(sql`begin`);
  try {
    for (const statement of statements) await statement;
    await plain.run(sql`commit`);
  } catch (error) {
    await plain.run(sql`rollback`);
    throw error;
  }
}

/** Finds the board and what this request may do there, or refuses. */
export async function open(
  db: Database,
  door: Door,
  userId: string | null,
  need: 'look' | 'edit' | 'owner' = 'look'
): Promise<Entry> {
  let entry: Entry | null = null;
  if (isToken(door?.token)) {
    const [row] = await db
      .select({ board, linkId: link.id, role: link.role })
      .from(link)
      .innerJoin(board, eq(board.id, link.boardId))
      .where(and(eq(link.token, door.token), isNull(link.offAt)))
      .limit(1);
    if (row) entry = { board: row.board, role: row.role, linkId: row.linkId };
  } else if (userId && isBoardId(door?.board)) {
    const [row] = await db
      .select()
      .from(board)
      .where(and(eq(board.id, door.board), eq(board.ownerId, userId)))
      .limit(1);
    if (row) entry = { board: row, role: 'owner', linkId: null };
  }
  if (!entry) throw outside();
  if (need === 'owner' && entry.role !== 'owner') throw outside();
  if (need === 'edit' && entry.role === 'look')
    throw new Refusal(
      'look-only',
      'This link is for looking. Ask the owner for a link that can edit.'
    );
  return entry;
}

/** Signs a browser in to a board. The same browser keeps the same ID. */
async function meet(db: Database, entry: Entry, me: Me): Promise<void> {
  if (!isId(me?.id) || typeof me.secret !== 'string' || me.secret.length < 16)
    throw new Refusal('invalid', 'This browser couldn’t join the board.');
  const secret = await hashOf(me.secret.slice(0, 200));
  const [known] = await db
    .select({ secret: visitor.secret, linkId: visitor.linkId })
    .from(visitor)
    .where(and(eq(visitor.boardId, entry.board.id), eq(visitor.id, me.id)))
    .limit(1);
  if (known && known.secret !== secret)
    throw new Refusal('invalid', 'This browser couldn’t join the board.');
  const name = (cleanText(me.name) ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!known) {
    const [{ n } = { n: 0 }] = await db
      .select({ n: sql<number>`count(*)` })
      .from(visitor)
      .where(eq(visitor.boardId, entry.board.id));
    await db
      .insert(visitor)
      .values({
        boardId: entry.board.id,
        id: me.id,
        secret,
        linkId: entry.linkId,
        name: name || (entry.role === 'look' ? 'Someone looking' : 'Someone'),
        ink: INKS[(n + 1) % 4]!,
        seenAt: new Date()
      })
      .onConflictDoNothing();
  } else if (name || known.linkId !== entry.linkId)
    await db
      .update(visitor)
      .set({ ...(name ? { name } : {}), linkId: entry.linkId })
      .where(and(eq(visitor.boardId, entry.board.id), eq(visitor.id, me.id)));
}

const cleanTrail = (raw: unknown): [number, number, number][] =>
  Array.isArray(raw)
    ? raw
        .slice(-60)
        .filter(
          (p): p is [number, number, number] =>
            Array.isArray(p) && p.length === 3 && p.every((n) => Number.isFinite(n))
        )
        .map((p) => p.map((n) => Math.round(n)) as [number, number, number])
    : [];

/** What happened on a board since a change number, and who is there. */
export async function news(
  db: Database,
  input: { door: Door; me?: Me; since: number; trail?: unknown },
  userId: string | null,
  known?: Entry
): Promise<News> {
  const entry = known ?? (await open(db, input.door, userId));
  const boardId = entry.board.id;
  const now = Date.now();
  if (input.me) {
    if (!known) await meet(db, entry, input.me);
    await db
      .update(visitor)
      .set({
        seenAt: new Date(now),
        trail: JSON.stringify(cleanTrail(input.trail))
      })
      .where(and(eq(visitor.boardId, boardId), eq(visitor.id, input.me.id)));
  }
  const since = Number.isInteger(input.since) ? Math.max(0, input.since) : 0;
  const [head] = await db
    .select({ seq: board.seq, title: board.title })
    .from(board)
    .where(eq(board.id, boardId));
  if (!head) throw outside();
  const people = await db
    .select({
      id: visitor.id,
      name: visitor.name,
      ink: visitor.ink,
      trail: visitor.trail
    })
    .from(visitor)
    .leftJoin(link, eq(link.id, visitor.linkId))
    .where(
      and(
        eq(visitor.boardId, boardId),
        gt(visitor.seenAt, new Date(now - HERE_MS)),
        isNull(link.offAt)
      )
    )
    .limit(30);
  const out: News = {
    seq: head.seq,
    role: entry.role,
    title: head.title,
    patches: [],
    people: people
      .filter((p) => p.id !== input.me?.id)
      .map((p) => ({
        id: p.id,
        name: p.name,
        ink: p.ink as Ink,
        trail: JSON.parse(p.trail) as Person['trail']
      })),
    now
  };
  if (since === head.seq) return out;
  if (since > 0 && since < head.seq && head.seq - since <= CATCH_UP) {
    const rows = await db
      .select({ seq: change.seq, patches: change.patches })
      .from(change)
      .where(and(eq(change.boardId, boardId), gt(change.seq, since)))
      .orderBy(change.seq);
    if (rows.length && rows[0]!.seq === since + 1) {
      out.seq = rows[rows.length - 1]!.seq;
      out.patches = rows.flatMap((r) => JSON.parse(r.patches) as Patch[]);
      return out;
    }
  }
  const rows = await db
    .select({ data: item.data, versions: item.versions })
    .from(item)
    .where(eq(item.boardId, boardId));
  out.all = rows.map((r) => ({
    item: JSON.parse(r.data) as Item,
    v: JSON.parse(r.versions) as Versions
  }));
  return out;
}

const cleanOps = (raw: unknown, now: number): Op[] => {
  if (!Array.isArray(raw) || raw.length > LIMIT_OPS)
    throw new Refusal('invalid', 'These changes couldn’t be read.');
  const ops: Op[] = [];
  for (const entry of raw as Record<string, unknown>[]) {
    if (!entry || !isId(entry.id)) continue;
    const set = cleanFields(entry.set);
    // Board details are 1 fixed item; nothing else may claim to be it.
    if (entry.id === META_ID) {
      if (set.kind && set.kind !== 'meta') continue;
    } else if (set.kind === 'meta') continue;
    if (!Object.keys(set).length) continue;
    const at = Number(entry.at);
    ops.push({
      id: entry.id,
      set,
      // A clock that runs ahead can't win every later argument.
      at: Number.isFinite(at) ? Math.min(at, now + 5000) : now,
      ...(typeof entry.base === 'string'
        ? { base: cleanText(entry.base) ?? '' }
        : {})
    });
  }
  return ops;
};

/** Saves someone's changes and answers with what the board now says. */
export async function save(
  db: Database,
  input: { door: Door; me: Me; batch: string; ops: unknown; since: number; trail?: unknown },
  userId: string | null
): Promise<News> {
  if (typeof input.batch !== 'string' || !/^[\w-]{8,64}$/.test(input.batch))
    throw new Refusal('invalid', 'These changes couldn’t be read.');
  let entry = await open(db, input.door, userId, 'edit');
  await meet(db, entry, input.me);
  const boardId = entry.board.id;
  const ops = cleanOps(input.ops, Date.now());
  for (let attempt = 0; ; attempt++) {
    const [done] = await db
      .select({ seq: change.seq })
      .from(change)
      .where(and(eq(change.boardId, boardId), eq(change.batch, input.batch)))
      .limit(1);
    if (done || !ops.length) break;
    // Check again on each try: the link may be off by now.
    if (attempt) entry = await open(db, input.door, userId, 'edit');
    const recs = await readItems(db, boardId, [...new Set(ops.map((o) => o.id))]);
    const fresh = new Set(ops.map((o) => o.id).filter((id) => !recs.has(id)));
    if (fresh.size) {
      const [{ n } = { n: 0 }] = await db
        .select({ n: sql<number>`count(*)` })
        .from(item)
        .where(eq(item.boardId, boardId));
      if (n + fresh.size > config.limits.itemsPerBoard)
        throw new Refusal(
          'limit',
          `A board holds at most ${config.limits.itemsPerBoard.toLocaleString('en-US')} things. Erase some and spray them away first.`
        );
    }
    const patches = new Map<string, Patch>();
    for (const raw of ops) {
      let op = raw;
      if (recs.has(op.id)) {
        // What a thing is never changes after it was made.
        const { kind: _kind, ...set } = op.set;
        op = { ...op, set };
      } else {
        const whole = cleanItem({ ...op.set, id: op.id });
        if (!whole) continue;
        op = { ...op, set: whole };
      }
      const result = applyOp(recs.get(op.id), op, input.me.id);
      if (!result) continue;
      recs.set(op.id, result.rec);
      const old = patches.get(op.id);
      patches.set(op.id, {
        id: op.id,
        set: { ...old?.set, ...result.patch.set },
        v: { ...old?.v, ...result.patch.v }
      });
    }
    if (!patches.size) break;
    const seq = entry.board.seq + 1;
    const rows = [...patches.keys()].map((id) => {
      const rec = recs.get(id)!;
      return [id, JSON.stringify(rec.item), JSON.stringify(rec.v)];
    });
    const title = recs.get(META_ID)?.item.text?.trim().slice(0, 120);
    try {
      await together(db, [
        db.insert(change).values({
          boardId,
          seq,
          batch: input.batch,
          visitorId: input.me.id,
          patches: JSON.stringify([...patches.values()]),
          createdAt: new Date()
        }),
        ...chunks(rows).map((part) =>
          db.run(sql`
            insert into item (board_id, id, data, versions, seq)
            select ${boardId}, value ->> 0, value ->> 1, value ->> 2, ${seq}
            from json_each(${JSON.stringify(part)}) where true
            on conflict (board_id, id) do update
            set data = excluded.data, versions = excluded.versions, seq = excluded.seq`)
        ),
        db
          .update(board)
          .set({
            seq,
            updatedAt: new Date(),
            ...(patches.has(META_ID) && title ? { title } : {})
          })
          .where(eq(board.id, boardId)),
        ...(seq % 100 === 0
          ? [
              db.run(
                sql`delete from change where board_id = ${boardId} and seq < ${seq - KEEP_CHANGES}`
              ),
              db.run(
                sql`delete from item where board_id = ${boardId} and data ->> '$.gone.clear' and data ->> '$.gone.at' < ${Date.now() - 7 * 86_400_000}`
              )
            ]
          : [])
      ]);
      break;
    } catch (error) {
      // Someone else saved at the same moment: read again and try again.
      if (attempt >= 7) throw error;
      const [head] = await db
        .select({ seq: board.seq })
        .from(board)
        .where(eq(board.id, boardId));
      if (!head) throw outside();
      if (head.seq === entry.board.seq) throw error;
      await new Promise((wait) => setTimeout(wait, Math.random() * 40 * attempt));
    }
  }
  return news(db, input, userId, entry);
}

/** Splits rows so that no single value gets near D1's 2 MB limit. */
function chunks(rows: string[][]): string[][][] {
  const out: string[][][] = [];
  let size = Infinity;
  for (const row of rows) {
    const bytes = row[1]!.length + row[2]!.length;
    if (size + bytes > 600_000) {
      out.push([]);
      size = 0;
    }
    out[out.length - 1]!.push(row);
    size += bytes;
  }
  return out;
}

async function readItems(db: Database, boardId: string, ids: string[]) {
  const rows = await db
    .select({ id: item.id, data: item.data, versions: item.versions })
    .from(item)
    .where(
      and(
        eq(item.boardId, boardId),
        sql`${item.id} in (select value from json_each(${JSON.stringify(ids)}))`
      )
    );
  return new Map<string, Rec>(
    rows.map((r) => [
      r.id,
      { item: JSON.parse(r.data) as Item, v: JSON.parse(r.versions) as Versions }
    ])
  );
}

// ---- Boards of an account ----------------------------------------------------

/** Puts a board from this browser in the account. Safe to repeat. */
export async function claim(
  db: Database,
  input: { id: string; title: string },
  userId: string | null
): Promise<{ id: string }> {
  if (!userId) throw new Refusal('sign-in', 'Sign in to save boards to an account.');
  if (!isBoardId(input?.id)) throw new Refusal('invalid', 'This board couldn’t be saved.');
  const [mine] = await db
    .select({ id: board.id })
    .from(board)
    .where(and(eq(board.id, input.id), eq(board.ownerId, userId)));
  if (mine) return mine;
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)` })
    .from(board)
    .where(eq(board.ownerId, userId));
  if (n >= config.limits.boardsPerAccount)
    throw new Refusal(
      'limit',
      `An account holds ${config.limits.boardsPerAccount} boards. Delete 1 you no longer need.`
    );
  const now = new Date();
  const [made] = await db
    .insert(board)
    .values({
      id: input.id,
      ownerId: userId,
      title: (cleanText(input.title) || 'Untitled board').slice(0, 120),
      createdAt: now,
      updatedAt: now
    })
    .onConflictDoNothing()
    .returning({ id: board.id });
  if (!made) throw outside();
  return made;
}

export async function boardsOf(db: Database, userId: string | null) {
  if (!userId) return [];
  // Drizzle drops the table name from columns inside `sql` here, so the inner
  // counts name `board.id` themselves.
  return db
    .select({
      id: board.id,
      title: board.title,
      updatedAt: board.updatedAt,
      things: sql<number>`(select count(*) from item where item.board_id = board.id and item.id <> ${META_ID} and (item.data ->> '$.gone') is null)`,
      shared: sql<number>`(select count(*) from link where link.board_id = board.id and link.off_at is null)`
    })
    .from(board)
    .where(eq(board.ownerId, userId))
    .orderBy(desc(board.updatedAt));
}

/** Deletes a board for good. Returns the photos to delete from Storage. */
export async function removeBoard(
  db: Database,
  boardId: string,
  userId: string | null
): Promise<string[]> {
  const entry = await open(db, { board: boardId }, userId, 'owner');
  const keys = await db
    .select({ key: photo.storageKey })
    .from(photo)
    .where(eq(photo.boardId, entry.board.id));
  await db.delete(board).where(eq(board.id, entry.board.id));
  return keys.map((k) => k.key);
}

// ---- Links -------------------------------------------------------------------

export type Links = Record<'look' | 'edit', string | null>;

export async function linksOf(
  db: Database,
  boardId: string,
  userId: string | null
): Promise<Links> {
  const entry = await open(db, { board: boardId }, userId, 'owner');
  const rows = await db
    .select({ role: link.role, token: link.token })
    .from(link)
    .where(and(eq(link.boardId, entry.board.id), isNull(link.offAt)))
    .orderBy(link.createdAt);
  const out: Links = { look: null, edit: null };
  for (const row of rows) out[row.role] = row.token;
  return out;
}

/** Turns a link on, turns it off, or swaps it for a new one. */
export async function setLink(
  db: Database,
  input: { board: string; role: 'look' | 'edit'; to: 'on' | 'off' | 'new' },
  userId: string | null
): Promise<Links> {
  const entry = await open(db, { board: input.board }, userId, 'owner');
  if (!['look', 'edit'].includes(input.role) || !['on', 'off', 'new'].includes(input.to))
    throw new Refusal('invalid', 'This link couldn’t be changed.');
  const now = await linksOf(db, input.board, userId);
  const boardId = entry.board.id;
  if (input.to === 'on' && now[input.role]) return now;
  await together(db, [
    db
      .update(link)
      .set({ offAt: new Date() })
      .where(
        and(eq(link.boardId, boardId), eq(link.role, input.role), isNull(link.offAt))
      ),
    ...(input.to === 'off'
      ? []
      : [
          db.insert(link).values({
            id: newRowId(),
            boardId,
            role: input.role,
            token: newToken(),
            createdAt: new Date()
          })
        ])
  ]);
  return linksOf(db, input.board, userId);
}

// ---- Emails --------------------------------------------------------------------

const today = () => new Date().toISOString().slice(0, 10);

/** Counts 1 email against today's limit, or refuses. */
export async function spendEmail(db: Database, most = config.limits.emailsPerDay) {
  const [row] = await db
    .insert(emailDay)
    .values({ day: today(), sent: 1 })
    .onConflictDoUpdate({
      target: emailDay.day,
      set: { sent: sql`${emailDay.sent} + 1` },
      setWhere: sql`${emailDay.sent} < ${most}`
    })
    .returning({ sent: emailDay.sent });
  if (!row)
    throw new Refusal(
      'limit',
      'The app has sent all the emails it can today. Try again tomorrow.'
    );
}

/** Saves an invitation. The email goes to the address in the saved row. */
export async function invite(
  db: Database,
  input: { board: string; email: string; role: 'look' | 'edit' },
  user: { id: string; emailVerified: boolean } | null
): Promise<{ email: string; title: string; token: string; role: 'look' | 'edit' }> {
  const entry = await open(db, { board: input?.board }, user?.id ?? null, 'owner');
  if (!user?.emailVerified)
    throw new Refusal('invalid', 'Confirm your own email address first, then invite people.');
  const email = String(input.email ?? '').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@<>",;]+@[^\s@<>",;]+\.[a-z]{2,}$/.test(email))
    throw new Refusal('invalid', 'Enter an email address, like ana@example.com.');
  const role = input.role === 'edit' ? 'edit' : 'look';
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)` })
    .from(invitation)
    .where(and(eq(invitation.boardId, entry.board.id), eq(invitation.day, today())));
  if (n >= config.limits.invitationsPerBoardPerDay)
    throw new Refusal(
      'limit',
      `A board can send ${config.limits.invitationsPerBoardPerDay} invitations a day. Copy the link and send it yourself.`
    );
  await spendEmail(db);
  const links = await setLink(db, { board: entry.board.id, role, to: 'on' }, user.id);
  const token = links[role]!;
  const [row] = await db.select({ id: link.id }).from(link).where(eq(link.token, token));
  await db.insert(invitation).values({
    id: newRowId(),
    boardId: entry.board.id,
    linkId: row!.id,
    email,
    day: today(),
    createdAt: new Date()
  });
  return { email, title: entry.board.title, token, role };
}

// ---- Photos --------------------------------------------------------------------

/** Tells a real photo from anything else, and finds hidden camera data. */
export function photoKind(bytes: Uint8Array): { type: string; tagged: boolean } | null {
  const text = (from: number, to: number) =>
    String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length < 32) return null;
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') {
    let tagged = false;
    for (let at = 12; at + 8 <= bytes.length; ) {
      const name = text(at, at + 4);
      if (name === 'EXIF' || name === 'XMP ') tagged = true;
      const size =
        bytes[at + 4]! | (bytes[at + 5]! << 8) | (bytes[at + 6]! << 16) | (bytes[at + 7]! * 2 ** 24);
      at += 8 + size + (size % 2);
    }
    return { type: 'image/webp', tagged };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    let tagged = false;
    for (let at = 2; at + 4 < bytes.length && bytes[at] === 0xff; ) {
      const marker = bytes[at + 1]!;
      if (marker === 0xda) break;
      if (marker === 0xe1) tagged = true;
      at += 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!);
    }
    return { type: 'image/jpeg', tagged };
  }
  return null;
}

/** Checks that a photo may be stored, and for which board. */
export async function admitPhoto(
  db: Database,
  door: Door,
  bytes: Uint8Array,
  userId: string | null
): Promise<{ id: string; boardId: string; storageKey: string; contentType: string }> {
  const entry = await open(db, door, userId, 'edit');
  if (!userId) throw new Refusal('sign-in', 'Sign in to pin photos to a shared board.');
  if (bytes.length > config.limits.photoMegabytes * 1024 * 1024)
    throw new Refusal('limit', `Photos can be up to ${config.limits.photoMegabytes} MB.`);
  const kind = photoKind(bytes);
  if (!kind) throw new Refusal('invalid', 'This file isn’t a photo the board can show.');
  if (kind.tagged)
    throw new Refusal('invalid', 'This photo still has camera data in it. Pin it from the board, which removes it.');
  const id = newRowId();
  return {
    id,
    boardId: entry.board.id,
    storageKey: `boards/${entry.board.id}/${id}`,
    contentType: kind.type
  };
}
export async function recordPhoto(
  db: Database,
  row: { id: string; boardId: string; storageKey: string; contentType: string; bytes: number },
  userId: string
) {
  await db.insert(photo).values({ ...row, ownerId: userId, createdAt: new Date() });
}

export async function findPhoto(
  db: Database,
  door: Door,
  id: string,
  userId: string | null
) {
  const entry = await open(db, door, userId);
  const [row] = await db
    .select({ storageKey: photo.storageKey, contentType: photo.contentType })
    .from(photo)
    .where(and(eq(photo.id, String(id)), eq(photo.boardId, entry.board.id)));
  if (!row) throw outside();
  return row;
}
