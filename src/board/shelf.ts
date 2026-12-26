/** Boards and photos kept in this browser, in IndexedDB. */
import type { Op, Rec } from './merge';

export type Record_ = {
  id: string;
  title: string;
  updatedAt: number;
  things: number;
  recs: Rec[];
  /** This browser on this board: an ID and a secret only it knows. */
  me: { id: string; secret: string; name: string };
  /** Where the board also lives: nowhere, an account, or behind a link. */
  home: 'here' | 'account' | 'link';
  userId?: string;
  token?: string;
  role?: 'owner' | 'edit' | 'look';
  since: number;
  pending: Op[];
  settled: [string, Rec | null][];
  /** False until someone changes a board that came with the app. */
  touched: boolean;
};
/** Left where a board was when it moved to an account. */
export type Moved = {
  id: string;
  movedTo: string;
  userId: string;
  /** Whether someone was told here, signed in and signed out. */
  told: { in?: boolean; out?: boolean };
};
export type Card = Omit<Record_, 'recs' | 'pending' | 'settled' | 'me'> & {
  waiting: number;
};
export type { Record_ as BoardRecord };

let opened: Promise<IDBDatabase> | null = null;
const base = () =>
  (opened ??= new Promise<IDBDatabase>((done, fail) => {
    const request = indexedDB.open('sprawl', 1);
    request.onupgradeneeded = () => {
      for (const name of ['boards', 'cards'])
        request.result.createObjectStore(name, { keyPath: 'id' });
      request.result.createObjectStore('photos');
    };
    request.onsuccess = () => done(request.result);
    request.onerror = () => fail(request.error);
  }).catch((error) => {
    opened = null;
    throw error;
  }));

async function run<T>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => IDBRequest<T> | void
): Promise<T> {
  const db = await base();
  return new Promise((done, fail) => {
    const tx = db.transaction(stores, mode);
    const request = work(tx);
    tx.oncomplete = () => done((request ? request.result : undefined) as T);
    tx.onerror = tx.onabort = () => fail(tx.error);
    // Without this, a page that closes right now could take the write with it.
    if (mode === 'readwrite') tx.commit?.();
  });
}

const read = (id: string) =>
  run<Record_ | Moved | undefined>(['boards'], 'readonly', (tx) => tx.objectStore('boards').get(id));
export const readBoard = async (id: string): Promise<Record_ | undefined> => {
  const found = await read(id);
  return found && 'movedTo' in found ? undefined : found;
};
export const readMoved = async (id: string): Promise<Moved | undefined> => {
  const found = await read(id);
  return found && 'movedTo' in found ? found : undefined;
};
export const writeMoved = (note: Moved) =>
  run<void>(['boards'], 'readwrite', (tx) => {
    tx.objectStore('boards').put(note);
  });
export const listCards = () =>
  run<Card[]>(['cards'], 'readonly', (tx) => tx.objectStore('cards').getAll());
const put = (tx: IDBTransaction, record: Record_) => {
  const { recs: _recs, pending, settled: _settled, me: _me, ...card } = record;
  tx.objectStore('boards').put(record);
  tx.objectStore('cards').put({ ...card, waiting: pending.length });
};
export const writeBoard = (record: Record_) =>
  run<void>(['boards', 'cards'], 'readwrite', (tx) => put(tx, record));
/** Puts a board under its new ID and a note under the old one, in 1 step. */
export const moveBoard = (record: Record_, note: Moved) =>
  run<void>(['boards', 'cards'], 'readwrite', (tx) => {
    put(tx, record);
    tx.objectStore('boards').put(note);
    tx.objectStore('cards').delete(note.id);
  });
export const dropBoard = (id: string) =>
  run<void>(['boards', 'cards'], 'readwrite', (tx) => {
    tx.objectStore('boards').delete(id);
    tx.objectStore('cards').delete(id);
  });
export const readPhoto = (src: string) =>
  run<Blob | undefined>(['photos'], 'readonly', (tx) =>
    tx.objectStore('photos').get(src)
  );
export const writePhoto = (src: string, blob: Blob) =>
  run<void>(['photos'], 'readwrite', (tx) => {
    tx.objectStore('photos').put(blob, src);
  });

export const newBoardId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
};
