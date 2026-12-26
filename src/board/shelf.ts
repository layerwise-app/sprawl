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
  });
}

export const readBoard = (id: string) =>
  run<Record_ | undefined>(['boards'], 'readonly', (tx) =>
    tx.objectStore('boards').get(id)
  );
export const listCards = () =>
  run<Card[]>(['cards'], 'readonly', (tx) => tx.objectStore('cards').getAll());
export const writeBoard = (record: Record_) =>
  run<void>(['boards', 'cards'], 'readwrite', (tx) => {
    const { recs: _recs, pending, settled: _settled, me: _me, ...card } = record;
    tx.objectStore('boards').put(record);
    tx.objectStore('cards').put({ ...card, waiting: pending.length });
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
