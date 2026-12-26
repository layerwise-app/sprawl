import { fitNote } from './ink';
import {
  applyOp,
  applyPatch,
  groupOf,
  type Group,
  type Op,
  type Patch,
  type Rec
} from './merge';
import { isLive, META_ID, type Item } from './types';

type Before = {
  id: string;
  /** Null when this step made the item. */
  set: Partial<Item> | null;
  stamps: Partial<Record<Group, number>>;
};
type Step = Before[];

export const newId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_');
};

/**
 * One open board: everything on it, the person's own undo steps, and changes
 * that are still on their way to the server.
 */
export class Doc {
  readonly recs = new Map<string, Rec>();
  /** Settled versions of items that have changes on their way. */
  private settled = new Map<string, Rec | null>();
  pending: Op[] = [];
  /** How many of them are on their way right now. */
  inFlight = 0;
  /** Keep changes for the server. Off for boards that live only here. */
  synced = false;
  canEdit = true;
  revision = 0;
  private undoSteps: Step[] = [];
  private redoSteps: Step[] = [];
  private step: Map<string, Op> | null = null;
  private listeners = new Set<(ids: Set<string>, mine: boolean) => void>();
  private clock = 0;
  /** How far this device's clock is from the server's. */
  skew = 0;

  constructor(
    public me: string,
    items: Iterable<Item> = []
  ) {
    for (const item of items) this.load({ item: { ...item }, v: {} });
  }

  load(rec: Rec) {
    if (rec.item.kind === 'note') fitNote(rec.item);
    this.recs.set(rec.item.id, rec);
  }

  get = (id: string): Item | undefined => this.recs.get(id)?.item;
  get meta(): Item | undefined {
    return this.get(META_ID);
  }
  get title(): string {
    return this.meta?.text || 'Untitled board';
  }
  live(): Item[] {
    const out: Item[] = [];
    for (const { item } of this.recs.values()) if (isLive(item)) out.push(item);
    return out;
  }
  all(): Item[] {
    return Array.from(this.recs.values(), (rec) => rec.item);
  }

  subscribe(listener: (ids: Set<string>, mine: boolean) => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
  private tell(ids: Iterable<string>, mine: boolean) {
    this.revision++;
    const set = new Set(ids);
    for (const listener of this.listeners) listener(set, mine);
  }

  /** Always later than anything already seen, even if this clock is slow. */
  now() {
    this.clock = Math.max(Date.now() + this.skew, this.clock + 1);
    return this.clock;
  }

  /** Groups changes into 1 undo step. */
  change(work: () => void): void {
    if (!this.canEdit) return;
    if (this.step) return work();
    this.step = new Map();
    try {
      work();
    } finally {
      const ops = [...this.step.values()];
      this.step = null;
      const before = this.commit(ops);
      if (before.length) {
        this.undoSteps.push(before);
        if (this.undoSteps.length > 300) this.undoSteps.shift();
        this.redoSteps = [];
      }
    }
  }

  /**
   * Runs several changes that each see the one before, as 1 undo step.
   */
  group<T>(work: () => T): T {
    const start = this.undoSteps.length;
    const result = work();
    if (this.undoSteps.length > start + 1) {
      const merged = new Map<string, Before>();
      for (const before of this.undoSteps.splice(start).flat()) {
        const first = merged.get(before.id);
        if (!first) merged.set(before.id, { ...before });
        else {
          if (first.set) first.set = { ...before.set, ...first.set };
          first.stamps = { ...first.stamps, ...before.stamps };
        }
      }
      this.undoSteps.push([...merged.values()]);
    }
    return result;
  }

  /** Changes that nobody made by hand, so undo skips them. */
  quietly(work: () => void) {
    const start = this.undoSteps.length;
    const redo = this.redoSteps;
    work();
    this.undoSteps.length = Math.min(this.undoSteps.length, start);
    this.redoSteps = redo;
  }

  private going = { key: '', at: 0 };
  /** Changes with the same key in a row, such as typing, are 1 undo step. */
  keepGoing(key: string, work: () => void) {
    const now = Date.now();
    const start = this.undoSteps.length;
    const same = key !== '' && this.going.key === key && now - this.going.at < 3000;
    this.going = { key, at: now };
    if (same && start) {
      const last = this.undoSteps.pop()!;
      const steps = this.undoSteps;
      this.undoSteps = [];
      this.group(() => {
        this.undoSteps.push(last);
        work();
      });
      this.undoSteps = [...steps, ...this.undoSteps];
    } else this.group(work);
  }

  /** Removes something that was never finished, and the steps that made it. */
  discard(id: string) {
    this.change(() => this.set(id, { gone: { at: Date.now(), clear: true } }));
    const made = this.undoSteps.findIndex((step) =>
      step.some((b) => b.id === id && !b.set)
    );
    if (made < 0) return;
    for (let i = this.undoSteps.length - 1; i >= made; i--) {
      this.undoSteps[i] = this.undoSteps[i]!.filter((b) => b.id !== id);
      if (!this.undoSteps[i]!.length) this.undoSteps.splice(i, 1);
    }
    this.tell([], true);
  }

  set(id: string, fields: Partial<Item>) {
    if (!this.step) return this.change(() => this.set(id, fields));
    const old = this.step.get(id);
    const base = fields.text !== undefined ? this.get(id)?.text : undefined;
    this.step.set(id, {
      id,
      at: 0,
      set: { ...old?.set, ...fields },
      ...(old?.base !== undefined
        ? { base: old.base }
        : base !== undefined
          ? { base }
          : {})
    });
  }

  /** Reads through changes made earlier in the same step. */
  peek(id: string): Item | undefined {
    const op = this.step?.get(id);
    const item = this.get(id);
    return op ? ({ ...item, ...op.set, id } as Item) : item;
  }

  add(fields: Partial<Item> & Pick<Item, 'kind'>): string {
    const id = fields.id ?? newId();
    this.set(id, {
      x: 0,
      y: 0,
      w: 0,
      h: 0,
      rot: 0,
      z: this.topZ() + 1,
      ink: 'black',
      size: 'm',
      text: '',
      ...fields,
      id
    });
    return id;
  }

  private zCache = { revision: -1, z: 0 };
  topZ() {
    if (this.zCache.revision !== this.revision) {
      let z = 0;
      for (const { item } of this.recs.values()) z = Math.max(z, item.z);
      this.zCache = { revision: this.revision, z };
    }
    return this.zCache.z++;
  }

  wipe(ids: Iterable<string>, dx = 0, dy = 0) {
    const at = Date.now();
    this.change(() => {
      for (const id of ids) this.set(id, { gone: { at, dx, dy } });
    });
  }

  private commit(ops: Op[]): Step {
    const at = this.now();
    const before: Step = [];
    const changed: string[] = [];
    for (const op of ops) {
      op.at = at;
      const rec = this.recs.get(op.id);
      if (rec) {
        // Skip fields that already have this value.
        for (const key of Object.keys(op.set) as (keyof Item)[])
          if (key === 'id' || Object.is(rec.item[key], op.set[key]))
            delete op.set[key];
        if (!Object.keys(op.set).length) continue;
      }
      const done = applyOp(rec, op, this.me);
      if (!done) continue;
      const old: Record<string, unknown> = {};
      const stamps: Before['stamps'] = {};
      for (const key of Object.keys(op.set)) {
        old[key] = rec?.item[key as keyof Item] ?? defaultFor(key);
        stamps[groupOf(key)] = at;
      }
      before.push({ id: op.id, set: rec ? (old as Partial<Item>) : null, stamps });
      this.recs.set(op.id, done.rec);
      changed.push(op.id);
      if (this.synced) {
        if (!this.settled.has(op.id)) this.settled.set(op.id, rec ?? null);
        // Typing sends the latest text, not every keystroke.
        const last = this.pending[this.pending.length - 1];
        if (
          last?.id === op.id &&
          this.pending.length > this.inFlight &&
          Object.keys(op.set).join() === 'text' &&
          Object.keys(last.set).join() === 'text'
        )
          this.pending[this.pending.length - 1] = { ...op, base: last.base };
        else this.pending.push(op);
      }
    }
    if (changed.length) this.tell(changed, true);
    return before;
  }

  get canUndo() {
    return this.undoSteps.length > 0;
  }
  get canRedo() {
    return this.redoSteps.length > 0;
  }

  /** Takes back this person's last step, and leaves other people's work. */
  private back(from: Step[], to: Step[]): string[] {
    while (from.length) {
      const step = from.pop()!;
      const ops: Op[] = [];
      for (const { id, set, stamps } of step) {
        const rec = this.recs.get(id);
        if (!rec) continue;
        if (!set) {
          ops.push({ id, at: 0, set: { gone: { at: Date.now(), clear: true } } });
          continue;
        }
        const mine: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(set)) {
          const group = groupOf(key);
          const stamp = rec.v[group];
          if (stamp && stamp[1] === this.me && stamp[0] === stamps[group])
            mine[key] = value;
        }
        if (Object.keys(mine).length)
          ops.push({
            id,
            at: 0,
            set: mine as Partial<Item>,
            ...('text' in mine ? { base: rec.item.text } : {})
          });
      }
      const before = this.commit(ops);
      if (!before.length) continue;
      // Older steps recorded older stamps; what they expect is back in place.
      for (const { id, stamps } of before)
        for (const group of Object.keys(stamps) as Group[])
          for (let i = from.length - 1; i >= 0; i--) {
            const entry = from[i]!.find(
              (b) => b.id === id && b.stamps[group] !== undefined
            );
            if (entry) {
              entry.stamps[group] = stamps[group];
              break;
            }
          }
      to.push(before);
      return before.map((b) => b.id);
    }
    return [];
  }
  undo = () => (this.canEdit ? this.back(this.undoSteps, this.redoSteps) : []);
  redo = () => (this.canEdit ? this.back(this.redoSteps, this.undoSteps) : []);
  forgetSteps() {
    this.undoSteps = [];
    this.redoSteps = [];
  }

  /**
   * Takes in what the server settled on. `sent` is how many waiting changes
   * the server has now seen.
   */
  receive(patches: Patch[], sent = 0) {
    const touched = new Set<string>();
    for (const op of this.pending.splice(0, sent)) touched.add(op.id);
    for (const patch of patches) {
      const waiting = this.settled.has(patch.id);
      const next = applyPatch(
        (waiting ? this.settled.get(patch.id) : this.recs.get(patch.id)) ??
          undefined,
        patch
      );
      if (!next) continue;
      touched.add(patch.id);
      if (waiting) this.settled.set(patch.id, next);
      else this.recs.set(patch.id, next);
      for (const stamp of Object.values(patch.v))
        this.clock = Math.max(this.clock, Math.min(stamp[0], Date.now() + this.skew + 6e4));
    }
    for (const id of touched) {
      if (!this.settled.has(id)) continue;
      let rec = this.settled.get(id) ?? undefined;
      let waiting = false;
      for (const op of this.pending)
        if (op.id === id) {
          waiting = true;
          rec = applyOp(rec, op, this.me)?.rec ?? rec;
        }
      if (!waiting) this.settled.delete(id);
      if (rec) this.recs.set(id, rec);
    }
    if (touched.size) this.tell(touched, false);
  }

  /** Puts changes back in line after the board was closed before they left. */
  resume(pending: Op[], settled: [string, Rec | null][]) {
    this.pending = pending;
    this.settled = new Map(settled);
  }
  waiting() {
    return { pending: this.pending, settled: [...this.settled] };
  }

  /** Replaces everything, for example after a long time away. */
  replace(recs: Rec[]) {
    const waiting = this.pending;
    this.recs.clear();
    this.settled.clear();
    for (const rec of recs) this.load(rec);
    for (const op of waiting) {
      const rec = this.recs.get(op.id);
      if (!this.settled.has(op.id)) this.settled.set(op.id, rec ?? null);
      const done = applyOp(rec, op, this.me);
      if (done) this.recs.set(op.id, done.rec);
    }
    this.tell(this.recs.keys(), false);
  }
}

function defaultFor(key: string): unknown {
  if (key === 'gone' || key === 'home' || key === 'tidy') return null;
  if (key === 'struck' || key === 'link' || key === 'auto') return false;
  if (key === 'shape') return 'none';
  if (key === 'wrap' || key === 'parent' || key === 'ord') return null;
  return undefined;
}
