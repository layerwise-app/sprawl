/**
 * Keeps a shared board up to date without a permanent connection.
 *
 * Changes leave in small batches soon after they happen. News is asked for
 * every 2 seconds while someone else is there, every 15 seconds when alone,
 * and never in a hidden tab. Without a connection, work goes on and leaves
 * later.
 */
import { config } from '../config';
import {
  getNews,
  saveChanges,
  uploadPhoto,
  type Answer
} from '../lib/boards.functions';
import type { News, Person } from '../server/boards.server';
import type { Doc } from './doc';
import { newId } from './doc';
import type { Op } from './merge';
import { readPhoto, writePhoto, type BoardRecord } from './shelf';

export type Status = 'saved' | 'saving' | 'offline' | 'closed';
export type Hooks = {
  status?: (status: Status, message?: string) => void;
  people?: (people: Person[]) => void;
  role?: (role: News['role']) => void;
  problem?: (message: string) => void;
  trail?: () => [number, number, number][];
  saved?: () => void;
};

export class Closed extends Error {}
class Unreachable extends Error {}

export async function ask<T>(request: Promise<Answer<T>>): Promise<T> {
  let answer: Answer<T>;
  try {
    answer = await request;
  } catch {
    throw new Unreachable('There’s no connection right now.');
  }
  if (answer.ok) return answer.value;
  if (answer.code === 'outside') throw new Closed(answer.message);
  if (answer.code === 'failed') throw new Unreachable(answer.message);
  throw new Error(answer.message);
}

const MOST = 500_000;

export class Sync {
  people: Person[] = [];
  private timer = 0;
  private busy = false;
  private stopped = false;
  private failures = 0;
  private batch: { id: string; ops: Op[] } | null = null;
  private stops: (() => void)[] = [];

  constructor(
    readonly doc: Doc,
    readonly record: BoardRecord,
    private hooks: Hooks = {}
  ) {
    doc.synced = true;
  }
  get door() {
    return this.record.home === 'link'
      ? { token: this.record.token! }
      : { board: this.record.id };
  }
  headers = (): Record<string, string> =>
    this.record.home === 'link'
      ? { 'x-link': this.record.token! }
      : { 'x-board': this.record.id };

  start() {
    this.stops.push(
      this.doc.subscribe((_ids, mine) => {
        if (!mine || !this.doc.pending.length) return;
        this.hooks.status?.(navigator.onLine ? 'saving' : 'offline');
        this.soon(this.people.length ? 350 : 700);
      })
    );
    const awake = () => {
      if (document.hidden) {
        clearTimeout(this.timer);
        // Work that is still here leaves once; nothing is asked for.
        if (this.doc.pending.length) void this.turn();
      } else this.soon(0);
    };
    document.addEventListener('visibilitychange', awake);
    window.addEventListener('online', awake);
    const lost = () => this.hooks.status?.('offline');
    window.addEventListener('offline', lost);
    this.stops.push(
      () => document.removeEventListener('visibilitychange', awake),
      () => window.removeEventListener('online', awake),
      () => window.removeEventListener('offline', lost)
    );
    this.soon(0);
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.stops.forEach((stop) => stop());
    if (this.doc.pending.length && !this.busy) void this.exchange().catch(() => {});
  }
  private due = Infinity;
  private soon(ms: number) {
    if (this.stopped) return;
    const at = Date.now() + ms;
    if (this.due <= at && this.due > Date.now()) return;
    clearTimeout(this.timer);
    this.due = at;
    this.timer = window.setTimeout(() => void this.turn(), ms);
  }

  private async turn() {
    this.due = Infinity;
    if (this.busy || this.stopped) return;
    this.busy = true;
    try {
      await this.exchange();
      this.failures = 0;
      this.hooks.status?.(this.doc.pending.length ? 'saving' : 'saved');
    } catch (error) {
      if (error instanceof Closed) {
        this.stopped = true;
        this.hooks.status?.('closed', error.message);
      } else if (error instanceof Unreachable) {
        this.failures++;
        this.hooks.status?.('offline');
      } else {
        // The server refused these changes; sending them again won't help.
        this.failures++;
        this.hooks.problem?.(error instanceof Error ? error.message : 'The board couldn’t be saved.');
      }
    } finally {
      this.busy = false;
    }
    if (this.stopped || document.hidden) return;
    const { pollTogether, pollAlone } = config.timing;
    const wait = this.failures
      ? Math.min(30, 2 ** this.failures)
      : this.doc.pending.length
        ? 0.1
        : this.people.length
          ? pollTogether
          : pollAlone;
    this.soon(wait * 1000);
  }

  /** Sends what is waiting, takes in what is new. */
  async exchange() {
    await this.sendPhotos();
    const { doc, record } = this;
    const common = {
      door: this.door,
      me: record.me,
      since: record.since,
      trail: this.trail()
    };
    if (!this.batch && doc.pending.length && doc.canEdit) {
      const ops: Op[] = [];
      let size = 0;
      for (const op of doc.pending) {
        size += JSON.stringify(op).length;
        if (ops.length && (size > MOST || ops.length >= 1500)) break;
        ops.push(op);
      }
      this.batch = { id: newId() + newId(), ops };
      doc.inFlight = ops.length;
    }
    const sent = this.batch;
    const began = Date.now();
    let news: News;
    try {
      const text = await ask<string>(
        sent
          ? saveChanges({
              data: {
                ...common,
                batch: sent.id,
                // `null` clears a field; JSON would drop `undefined`.
                ops: JSON.stringify(sent.ops, (_key, value: unknown) => value === undefined ? null : value)
              }
            })
          : getNews({ data: common })
      );
      news = JSON.parse(text) as News;
    } catch (error) {
      if (sent && !(error instanceof Unreachable)) {
        this.batch = null;
        doc.inFlight = 0;
      }
      throw error;
    }
    doc.skew = news.now - (began + Date.now()) / 2;
    if (Math.abs(doc.skew) < 1500) doc.skew = 0;
    doc.inFlight = 0;
    this.batch = null;
    if (news.role !== record.role) {
      record.role = news.role;
      this.hooks.role?.(news.role);
    }
    if (news.all) {
      if (sent) doc.pending.splice(0, sent.ops.length);
      doc.replace(news.all);
    } else doc.receive(news.patches, sent?.ops.length ?? 0);
    record.since = news.seq;
    this.people = news.people;
    this.hooks.people?.(news.people);
    this.hooks.saved?.();
  }

  private lastTrail = 0;
  private trail() {
    const trail = this.hooks.trail?.() ?? [];
    const fresh = trail.filter((p) => p[2] > this.lastTrail);
    this.lastTrail = trail[trail.length - 1]?.[2] ?? this.lastTrail;
    const use = fresh.length ? fresh : trail.slice(-1);
    const first = use[0]?.[2] ?? 0;
    return use.map(([x, y, t]) => [x, y, t - first] as [number, number, number]);
  }

  /** Moves photos from this browser to the account's storage. */
  private async sendPhotos() {
    if (this.record.role === 'look' || !this.signedIn) return;
    const waiting = new Map<string, string[]>();
    for (const item of this.doc.live())
      if (item.kind === 'photo' && item.src?.startsWith('local:') && !this.failed.has(item.src))
        waiting.set(item.src, [...(waiting.get(item.src) ?? []), item.id]);
    for (const [src, ids] of waiting) {
      const blob = await readPhoto(src).catch(() => undefined);
      if (!blob) {
        this.failed.add(src);
        continue;
      }
      const form = new FormData();
      form.set('photo', new File([blob], 'photo', { type: blob.type }));
      for (const [key, value] of Object.entries(this.door)) form.set(key, value);
      try {
        const { id } = await ask(uploadPhoto({ data: form }));
        await writePhoto(`photo:${id}`, blob).catch(() => {});
        this.doc.quietly(() => ids.forEach((item) => this.doc.set(item, { src: `photo:${id}` })));
      } catch (error) {
        if (error instanceof Closed) throw error;
        this.failed.add(src);
        this.hooks.problem?.(
          `${error instanceof Error ? error.message : 'A photo couldn’t be stored.'} The photo stays in this browser.`
        );
      }
    }
  }
  signedIn = false;
  private failed = new Set<string>();
}
