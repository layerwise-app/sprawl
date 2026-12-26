/**
 * What happens when someone touches the board: drawing, erasing, moving,
 * writing, tidying, and walking through. No React here; the interface reads
 * `state` and calls these methods.
 */
import { config, type Ink } from '../config';
import { travel } from './camera';
import { cleanItem, cleanText } from './clean';
import { newId, type Doc } from './doc';
import {
  boundsOf,
  center,
  clamp,
  dist,
  gapBetween,
  grow,
  rotate,
  round,
  union
} from './geometry';
import { fitNote, inkFields, NIB, nibFor, PADDING, strokeFrom } from './ink';
import { layout, TYPE } from './lettering';
import {
  addBranch,
  branchIds,
  describe,
  followBoard,
  moveBranch,
  outlineText,
  parseList,
  plantList,
  rowsOf
} from './outline';
import { straighten, type Straight } from './straighten';
import { structure, type Unit } from './structure';
import {
  applyTidy,
  between,
  fieldsAt,
  homeAfterMove,
  keepTidy,
  placeOf,
  planTidy,
  settleAt
} from './tidy';
import type { Item, Place, Point, Rect, Size, TidyKind } from './types';
import { paintStroke, View, type Camera } from './view';

export type Tool =
  'pen' | 'eraser' | 'spray' | 'select' | 'text' | 'box' | 'arrow' | 'magnet' | 'frame';

export type Peer = {
  id: string;
  name: string;
  ink: Ink;
  /** Recent pointer places: x, y, and milliseconds since the first. */
  trail: [number, number, number][];
  since: number;
};

export type AppState = {
  tool: Tool;
  ink: Ink;
  size: Size;
  selection: ReadonlySet<string>;
  editing: string | null;
  joining: string | null;
  tidying: boolean;
  tidyT: number | null;
  walk: { stops: string[]; at: number } | null;
  zoom: number;
  canUndo: boolean;
  canRedo: boolean;
  say: string;
};

type Sample = { x: number; y: number; p: number; t: number };
type Gesture =
  | { kind: 'pen'; samples: Sample[]; pressure: boolean; straight: Straight | null; snapAt: Point | null }
  | { kind: 'eraser'; masks: Map<string, Uint8Array>; whole: Set<string>; last: Point; dx: number; dy: number }
  | { kind: 'spray'; hits: Set<string> }
  | { kind: 'pan'; from: Point; camera: Camera }
  | { kind: 'marquee'; from: Point; to: Point; keep: Set<string> }
  | { kind: 'move'; from: Point; ids: Set<string>; lead: string; moved: boolean; target: string | null; wasSelected: boolean }
  | { kind: 'resize'; id: string; from: Point; w: number; h: number }
  | { kind: 'draw'; tool: 'box' | 'arrow' | 'frame'; from: Point; to: Point }
  | { kind: 'swipe'; from: Point }
  | { kind: 'wait' };

const ERASER = 24;
const SPRAY = 64;
const FAR_TOUCH = 34;

export const reducedMotion = () =>
  typeof matchMedia !== 'undefined' &&
  matchMedia('(prefers-reduced-motion: reduce)').matches;

export class App {
  state: AppState = {
    tool: 'pen',
    ink: 'black',
    size: 'm',
    selection: new Set(),
    editing: null,
    joining: null,
    tidying: false,
    tidyT: null,
    walk: null,
    zoom: 1,
    canUndo: false,
    canRedo: false,
    say: ''
  };
  view: View;
  peers: Peer[] = [];
  /** Recent places of this person's pointer, for people on the same board. */
  trail: [number, number, number][] = [];
  problem: (text: string) => void = () => {};
  keepPhoto: (file: File) => Promise<{ src: string; w: number; h: number }> =
    async () => {
      throw new Error('Photos are off.');
    };
  private listeners = new Set<() => void>();
  private gesture: Gesture | null = null;
  private pointer: Point = { x: -999, y: -999 };
  private pointerOver = false;
  private touches = new Map<number, Point>();
  private pinch: { d: number; mid: Point; camera: Camera } | null = null;
  private penSeen = 0;
  private holdTimer = 0;
  private holding: { id: string; at: number } | null = null;
  private snapTimer = 0;
  private space = false;
  private moving = 0;
  private droplets: { x: number; y: number; r: number; at: number }[] = [];
  /** Other people's changes, played back: when a stroke started to appear. */
  private arriving = new Map<string, { at: number; ms: number }>();
  private sliding = new Map<string, { from: Place; at: number }>();
  private stops: (() => void)[] = [];
  field: HTMLTextAreaElement | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly doc: Doc
  ) {
    this.view = new View(canvas, doc);
    this.view.overlay = this.overlay;
    this.view.onCamera = () => {
      if (Math.abs(this.view.camera.z - this.state.zoom) > 0.001)
        this.update({ zoom: this.view.camera.z });
      this.placeField();
    };
    this.stops.push(
      doc.subscribe((ids, mine) => {
        if (!mine) this.playBack(ids);
        this.view.changed(ids);
        const { selection } = this.state;
        const left = [...selection].filter((id) => {
          const item = doc.get(id);
          return item && !item.gone;
        });
        this.update({
          canUndo: doc.canUndo,
          canRedo: doc.canRedo,
          ...(left.length !== selection.size ? { selection: new Set(left) } : {})
        });
        if (this.state.editing && doc.get(this.state.editing)?.gone && !mine) this.stopEditing();
        this.placeField();
      })
    );
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions) => {
      canvas.addEventListener(type, fn, options);
      this.stops.push(() => canvas.removeEventListener(type, fn, options));
    };
    on('pointerdown', this.down);
    on('pointermove', this.move);
    on('pointerup', this.up);
    on('pointercancel', this.cancel);
    on('pointerleave', () => {
      this.pointerOver = false;
      this.view.paint();
    });
    on('dblclick', this.doubleClick);
    on('wheel', this.wheel, { passive: false });
    on('contextmenu', (e) => e.preventDefault());
    on('keydown', this.key);
    on('keyup', (e) => {
      if (e.key === ' ') this.space = false;
      this.cursor();
    });
    const fade = window.setInterval(() => this.view.fadeGhosts(), 30_000);
    this.stops.push(() => clearInterval(fade));
    const watch = new ResizeObserver(() => this.view.resize());
    watch.observe(canvas);
    this.stops.push(() => watch.disconnect());
    this.cursor();
  }
  destroy() {
    this.stops.forEach((stop) => stop());
    cancelAnimationFrame(this.moving);
    clearTimeout(this.holdTimer);
    clearTimeout(this.snapTimer);
    this.view.destroy();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  snapshot = () => this.state;
  update(next: Partial<AppState>) {
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
    this.view?.paint();
  }
  /** Tells screen readers what just happened. */
  say(text: string) {
    this.update({ say: this.state.say === text ? `${text}\u00a0` : text });
  }

  setTool(tool: Tool, ink?: Ink) {
    this.stopEditing();
    this.update({
      tool,
      ...(ink ? { ink } : {}),
      joining: null,
      ...(tool !== 'select' ? { selection: new Set() } : {})
    });
    this.cursor();
  }
  /** Changes the ink of what is selected, or picks up another marker. */
  pickInk(ink: Ink) {
    const { selection, tool } = this.state;
    if (tool === 'select' && selection.size) {
      this.doc.change(() => {
        for (const id of selection) this.doc.set(id, { ink });
      });
      this.update({ ink });
    } else this.setTool('pen', ink);
  }
  private cursor() {
    const { tool } = this.state;
    this.canvas.style.cursor =
      this.space || this.gesture?.kind === 'pan'
        ? 'grab'
        : !this.doc.canEdit || tool === 'select'
          ? 'default'
          : tool === 'text'
            ? 'text'
            : tool === 'eraser' || tool === 'spray' || tool === 'pen'
              ? 'none'
              : 'crosshair';
  }

  // ---- Camera ----------------------------------------------------------------

  private stopMoving() {
    cancelAnimationFrame(this.moving);
    this.moving = 0;
  }
  flyTo(camera: Camera, ms?: number): Promise<void> {
    this.stopMoving();
    if (reducedMotion()) {
      this.view.setCamera(camera);
      return Promise.resolve();
    }
    const trip = travel({ ...this.view.camera }, camera, this.view.width, this.view.height);
    const time = ms ?? trip.ms;
    return new Promise((done) => {
      const start = performance.now();
      const tick = (now: number) => {
        const t = clamp((now - start) / time, 0, 1);
        this.view.setCamera({ ...trip.at(t) });
        if (t < 1) this.moving = requestAnimationFrame(tick);
        else {
          this.moving = 0;
          done();
        }
      };
      this.moving = requestAnimationFrame(tick);
    });
  }
  fitAll(ms = 450) {
    const all = this.view.contentBounds();
    if (all) void this.flyTo(this.view.fit(all, this.view.width < 600 ? 20 : 56), ms);
  }
  zoomBy(factor: number) {
    const z = this.view.camera.z * factor;
    this.view.zoomAt({ x: this.view.width / 2, y: this.view.height / 2 }, z);
  }
  zoomTo(z: number) {
    this.view.zoomAt({ x: this.view.width / 2, y: this.view.height / 2 }, z);
  }
  /** Brings a thing into view if it isn't. */
  reveal(id: string) {
    const item = this.doc.get(id);
    if (!item) return;
    const r = boundsOf(item);
    const v = grow(this.view.visible(), -40 / this.view.camera.z);
    if (r.x >= v.x && r.y >= v.y && r.x + r.w <= v.x + v.w && r.y + r.h <= v.y + v.h) return;
    const c = center(r);
    const { z } = this.view.camera;
    void this.flyTo({ z, x: c.x - this.view.width / 2 / z, y: c.y - this.view.height / 2 / z }, 300);
  }

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    if (this.state.walk) return;
    this.stopMoving();
    const p = this.at(e);
    const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 400 : 1;
    if (e.ctrlKey || e.metaKey)
      this.view.zoomAt(p, this.view.camera.z * Math.exp(-clamp(e.deltaY * unit, -60, 60) * 0.0085));
    else {
      const { camera } = this.view;
      const [dx, dy] = e.shiftKey && !e.deltaX ? [e.deltaY, 0] : [e.deltaX, e.deltaY];
      this.view.setCamera({
        x: camera.x + (dx * unit) / camera.z,
        y: camera.y + (dy * unit) / camera.z
      });
    }
    this.track(p);
  };

  // ---- Pointer ---------------------------------------------------------------

  private at(e: { clientX: number; clientY: number }): Point {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  private track(p: Point) {
    this.pointer = p;
    const b = this.view.toBoard(p);
    const now = performance.now();
    const last = this.trail[this.trail.length - 1];
    if (!last || now - last[2] > 45) {
      this.trail.push([round(b.x), round(b.y), Math.round(now)]);
      if (this.trail.length > 60) this.trail.shift();
    }
  }

  /** The pen that is on the board now. Every other touch is a resting hand. */
  private penDown: number | null = null;

  private down = (e: PointerEvent) => {
    if (this.penDown !== null && e.pointerId !== this.penDown) return;
    if (e.pointerType === 'pen') {
      // The palm often lands first: drop what it started.
      if (this.touches.size) this.abandon();
      this.touches.clear();
      this.pinch = null;
      this.penDown = e.pointerId;
    }
    this.canvas.focus({ preventScroll: true });
    this.stopMoving();
    const p = this.at(e);
    this.track(p);
    this.pointerOver = e.pointerType !== 'touch';
    if (e.pointerType === 'pen') this.penSeen = Date.now();
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, p);
      if (this.touches.size === 2 && !this.state.walk) {
        this.abandon();
        const [a, b] = [...this.touches.values()] as [Point, Point];
        this.pinch = { d: dist(a, b), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, camera: { ...this.view.camera } };
        return;
      }
      if (this.touches.size > 2) return;
      // A palm next to a pen draws nothing, and neither does a wide contact.
      if (Date.now() - this.penSeen < 8000 || Math.max(e.width, e.height) > FAR_TOUCH * 2) {
        this.gesture = { kind: 'wait' };
        return;
      }
    }
    this.canvas.setPointerCapture(e.pointerId);
    if (this.state.walk) {
      this.gesture = { kind: 'swipe', from: p };
      return;
    }
    const b = this.view.toBoard(p);
    if (e.button === 1 || e.button === 2 || this.space) {
      this.gesture = { kind: 'pan', from: p, camera: { ...this.view.camera } };
      this.cursor();
      return;
    }
    if (this.state.editing) {
      const item = this.doc.get(this.state.editing);
      if (item && this.view.touches(item, b, 4)) {
        this.caretAt(item, b, e.shiftKey);
        this.gesture = { kind: 'wait' };
        e.preventDefault();
        return;
      }
      this.stopEditing();
      if (this.state.tool === 'text') {
        const other = this.view.hit(b);
        if (!other || other.kind !== 'note') {
          this.gesture = { kind: 'wait' };
          return;
        }
      }
    }
    if (!this.doc.canEdit) {
      this.gesture = { kind: 'pan', from: p, camera: { ...this.view.camera } };
      return;
    }
    const { tool } = this.state;
    // Holding a smudge brings its ink back, whatever is in hand.
    if (tool !== 'spray') {
      const ghost = this.view.hit(b, { ghosts: true, reach: 14 });
      if (ghost && !this.view.hit(b, { reach: 2 })) {
        this.holding = { id: ghost.id, at: performance.now() };
        this.holdTimer = window.setTimeout(this.bringBack, config.timing.smudgeHoldMs);
      }
    }
    if (tool === 'pen') {
      this.gesture = {
        kind: 'pen',
        samples: [{ ...b, p: e.pressure, t: e.timeStamp }],
        pressure: e.pointerType === 'pen',
        straight: null,
        snapAt: null
      };
    } else if (tool === 'eraser') {
      this.gesture = { kind: 'eraser', masks: new Map(), whole: new Set(), last: b, dx: 0, dy: 0 };
      if (!this.holding) this.rub(b, b);
    } else if (tool === 'spray') {
      this.gesture = { kind: 'spray', hits: new Set() };
      this.mist(p, b);
    } else if (tool === 'text') {
      const under = this.view.hit(b);
      e.preventDefault();
      this.gesture = { kind: 'wait' };
      if (under && (under.kind === 'note' || under.kind === 'frame')) this.edit(under.id);
      else this.writeAt(b);
    } else if (tool === 'magnet') {
      this.dropMagnet(b);
      this.gesture = { kind: 'wait' };
    } else if (tool === 'select') this.downSelect(b, e.shiftKey);
    else this.gesture = { kind: 'draw', tool, from: b, to: b };
    this.view.paint();
  };

  private downSelect(b: Point, more: boolean) {
    const { selection } = this.state;
    const only = selection.size === 1 ? this.doc.get([...selection][0]!) : null;
    if (only && this.canResize(only)) {
      const corner = rotate({ x: only.x + only.w, y: only.y + only.h }, center(only), only.rot);
      if (dist(corner, b) < 14 / this.view.camera.z) {
        this.gesture = { kind: 'resize', id: only.id, from: b, w: only.w, h: only.h };
        return;
      }
    }
    const hit = this.view.hit(b);
    if (!hit) {
      this.gesture = { kind: 'marquee', from: b, to: b, keep: more ? new Set(selection) : new Set() };
      if (!more) this.update({ selection: new Set() });
      return;
    }
    const wasSelected = selection.has(hit.id);
    let next = new Set(selection);
    if (more) {
      if (wasSelected) next.delete(hit.id);
      else next.add(hit.id);
    } else if (!wasSelected) next = new Set([hit.id]);
    this.update({ selection: next });
    if (!next.has(hit.id)) {
      this.gesture = { kind: 'wait' };
      return;
    }
    const ids = this.travelers(next);
    this.gesture = { kind: 'move', from: b, ids, lead: hit.id, moved: false, target: null, wasSelected };
    this.say(this.describe(hit.id));
  }

  /** What moves along: branches made by hand, marks, and a frame's things. */
  private travelers(chosen: ReadonlySet<string>): Set<string> {
    const s = this.view.structure();
    const out = new Set(chosen);
    const tidied = (this.doc.meta?.tidy?.t ?? 0) > 0.5;
    const follow = (unit: Unit) => {
      if (!out.has(unit.id)) out.add(unit.id);
      for (const extra of unit.extras) out.add(extra.id);
      for (const child of unit.children)
        if (child.item.link || unit.item.kind === 'frame' || (tidied && child.item.home)) follow(child);
    };
    for (const id of chosen) {
      const unit = s.owner.get(id);
      if (unit?.id === id) follow(unit);
    }
    return out;
  }

  private move = (e: PointerEvent) => {
    if (this.penDown !== null && e.pointerId !== this.penDown) return;
    const p = this.at(e);
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, p);
      if (this.pinch && this.touches.size >= 2) {
        const [a, b] = [...this.touches.values()] as [Point, Point];
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const { camera, d } = this.pinch;
        const z = clamp((camera.z * dist(a, b)) / Math.max(20, d), 0.08, 4);
        const world = { x: camera.x + this.pinch.mid.x / camera.z, y: camera.y + this.pinch.mid.y / camera.z };
        this.view.setCamera({ z, x: world.x - mid.x / z, y: world.y - mid.y / z });
        return;
      }
    }
    if (e.pointerType === 'pen') this.penSeen = Date.now();
    this.track(p);
    this.pointerOver = e.pointerType !== 'touch';
    const g = this.gesture;
    const b = this.view.toBoard(p);
    if (!g) {
      if (this.state.tool !== 'select' || this.state.joining) this.view.paint();
      return;
    }
    if (this.holding && dist(this.view.toScreen(this.startOf(g) ?? b), p) > 6) this.dropHold();
    if (g.kind === 'pen') {
      const events = e.getCoalescedEvents?.() ?? [];
      for (const c of events.length ? events : [e]) {
        const q = this.view.toBoard(this.at(c));
        const last = g.samples[g.samples.length - 1]!;
        if (dist(q, last) * this.view.camera.z < 0.8) continue;
        g.samples.push({ ...q, p: c.pressure, t: c.timeStamp });
      }
      if (g.straight) {
        // The straightened line's far end still follows the hand.
        if (dist(b, g.snapAt!) * this.view.camera.z > 5 && (g.straight.kind === 'line' || g.straight.kind === 'arrow'))
          g.straight = { ...g.straight, to: b };
      } else if (!g.snapAt || dist(b, g.snapAt) * this.view.camera.z > 3) {
        g.snapAt = b;
        clearTimeout(this.snapTimer);
        this.snapTimer = window.setTimeout(this.snap, config.timing.straightenHoldMs);
      }
    } else if (g.kind === 'eraser') {
      if (!this.holding) {
        const events = e.getCoalescedEvents?.() ?? [];
        for (const c of events.length ? events : [e]) {
          const q = this.view.toBoard(this.at(c));
          this.rub(g.last, q);
          g.dx = g.dx * 0.8 + (q.x - g.last.x) * 0.2;
          g.dy = g.dy * 0.8 + (q.y - g.last.y) * 0.2;
          g.last = q;
        }
      }
    } else if (g.kind === 'spray') this.mist(p, b);
    else if (g.kind === 'pan')
      this.view.setCamera({
        x: g.camera.x - (p.x - g.from.x) / g.camera.z,
        y: g.camera.y - (p.y - g.from.y) / g.camera.z
      });
    else if (g.kind === 'marquee') g.to = b;
    else if (g.kind === 'draw') g.to = b;
    else if (g.kind === 'resize') this.resizeBy(g, b);
    else if (g.kind === 'move') {
      if (!g.moved) {
        if (dist(g.from, b) * this.view.camera.z < 4) return;
        g.moved = true;
        this.view.liftUp(g.ids);
      }
      this.view.liftBy = { x: b.x - g.from.x, y: b.y - g.from.y };
      const under = this.view.hit(b, { skip: g.ids, reach: 2 });
      const unit = under && this.view.structure().owner.get(under.id);
      const lead = this.doc.get(g.lead);
      g.target =
        unit && (unit.item.kind === 'note' || unit.item.kind === 'photo') && lead && lead.kind !== 'magnet' && lead.kind !== 'arrow' && lead.kind !== 'ink' && lead.kind !== 'frame'
          ? unit.id
          : null;
    }
    this.view.paint();
  };

  private startOf(g: Gesture): Point | null {
    if (g.kind === 'pen') return g.samples[0]!;
    if (g.kind === 'move' || g.kind === 'marquee' || g.kind === 'draw' || g.kind === 'resize') return g.from;
    if (g.kind === 'eraser') return g.last;
    return null;
  }

  private up = (e: PointerEvent) => {
    if (this.penDown !== null && e.pointerId !== this.penDown) return;
    this.penDown = null;
    this.touches.delete(e.pointerId);
    if (this.pinch) {
      if (this.touches.size < 2) this.pinch = null;
      this.gesture = { kind: 'wait' };
      if (!this.touches.size) this.gesture = null;
      return;
    }
    const g = this.gesture;
    this.gesture = null;
    clearTimeout(this.snapTimer);
    this.dropHold();
    if (!g) return;
    const p = this.at(e);
    const b = this.view.toBoard(p);
    if (g.kind === 'pen') this.finishStroke(g);
    else if (g.kind === 'eraser') this.finishErasing(g);
    else if (g.kind === 'spray') this.finishSpraying(g);
    else if (g.kind === 'marquee') {
      const r = union([g.from, g.to].map((q) => ({ ...q, w: 0, h: 0 })))!;
      if (r.w * this.view.camera.z > 3 || r.h * this.view.camera.z > 3) {
        const next = new Set(g.keep);
        for (const item of this.view.within(r)) next.add(item.id);
        this.update({ selection: next });
        this.say(`${next.size} selected`);
      }
    } else if (g.kind === 'move') this.finishMove(g, b);
    else if (g.kind === 'draw') this.finishShape(g);
    else if (g.kind === 'swipe') this.finishSwipe(g, p);
    this.cursor();
    this.view.paint();
  };
  private cancel = (e: PointerEvent) => {
    if (this.penDown !== null && e.pointerId !== this.penDown) return;
    this.penDown = null;
    this.touches.delete(e.pointerId);
    if (this.touches.size < 2) this.pinch = null;
    this.abandon();
  };
  private abandon() {
    const g = this.gesture;
    this.gesture = null;
    clearTimeout(this.snapTimer);
    this.dropHold();
    if (g?.kind === 'move' && g.moved) this.view.putDown();
    if (g?.kind === 'eraser') this.view.hide([]);
    this.view.paint();
  }

  // ---- Ink -------------------------------------------------------------------

  private get nib() {
    return NIB * { s: 0.55, m: 1, l: 1.7, xl: 2.8 }[this.state.size];
  }

  private snap = () => {
    const g = this.gesture;
    if (g?.kind !== 'pen' || g.straight || this.holding) return;
    const straight = straighten(g.samples);
    if (!straight) return;
    g.straight = straight;
    g.snapAt = g.samples[g.samples.length - 1]!;
    this.say(
      { line: 'Straight line', arrow: 'Arrow', box: 'Box', oval: 'Circle' }[straight.kind]
    );
    this.view.paint();
  };

  private finishStroke(g: Extract<Gesture, { kind: 'pen' }>) {
    const { ink, size } = this.state;
    if (g.straight) {
      const { straight } = g;
      if ('rect' in straight) {
        const { rect } = straight;
        this.doc.add({
          kind: 'note',
          shape: straight.kind,
          ink,
          size: 'm',
          x: round(rect.x),
          y: round(rect.y),
          h: round(rect.h),
          wrap: round(rect.w)
        });
      } else this.addArrow(straight.from, straight.to, straight.kind === 'arrow');
      return;
    }
    const last = g.samples[g.samples.length - 1]!;
    let list = g.samples;
    if (list.length === 1) list = [last, { ...last, x: last.x + 0.1, t: last.t + 9 }];
    const pts = strokeFrom(list, g.pressure);
    const most = config.limits.pointsPerStroke * 4;
    this.doc.change(() => {
      for (let i = 0; i < pts.length; i += most - 4) {
        const part = pts.slice(i, i + most);
        if (part.length >= 8 || i === 0) this.doc.add({ kind: 'ink', ink, size, ...inkFields(part) });
      }
    });
  }

  private endNear(p: Point): { x: number; y: number; id?: string } {
    const reach = 26 / this.view.camera.z;
    let best: Item | null = null;
    let score = reach;
    for (const item of this.view.within(grow({ ...p, w: 0, h: 0 }, reach * 2), true)) {
      if (item.kind === 'arrow' || item.kind === 'magnet' || item.kind === 'frame') continue;
      const gap = gapBetween(boundsOf(item), { ...p, w: 0, h: 0 });
      const better = item.kind === 'ink' ? gap + reach * 0.5 : gap;
      if (better < score) {
        best = item;
        score = better;
      }
    }
    return { x: round(p.x), y: round(p.y), ...(best ? { id: best.id } : {}) };
  }

  addArrow(a: Point, b: Point, head = true): string | null {
    const from = this.endNear(a);
    const to = this.endNear(b);
    if (from.id && from.id === to.id) {
      delete from.id;
      delete to.id;
    }
    return this.doc.add({ kind: 'arrow', ink: this.state.ink, size: 's', from, to, head, bend: 0 });
  }

  // ---- Eraser, smudges, and spray ----------------------------------------------

  private rub(a: Point, b: Point) {
    const g = this.gesture;
    if (g?.kind !== 'eraser') return;
    const r = ERASER / this.view.camera.z;
    const area = grow(union([a, b].map((q) => ({ ...q, w: 0, h: 0 })))!, r);
    let found = false;
    for (const item of this.view.within(area, true)) {
      if (item.kind === 'frame' && !this.view.touches(item, b, 4)) continue;
      if (item.kind === 'ink') {
        const pts = item.pts!;
        const n = pts.length / 4;
        const mask = g.masks.get(item.id) ?? new Uint8Array(n);
        const c = center(item);
        const p = rotate(a, c, -item.rot);
        const q = rotate(b, c, -item.rot);
        let hit = g.masks.has(item.id);
        for (let i = 0; i < n; i++) {
          const x = item.x + pts[i * 4]!;
          const y = item.y + pts[i * 4 + 1]!;
          const dx = q.x - p.x;
          const dy = q.y - p.y;
          const l = dx * dx + dy * dy;
          const t = l ? clamp(((x - p.x) * dx + (y - p.y) * dy) / l, 0, 1) : 0;
          if (Math.hypot(x - p.x - dx * t, y - p.y - dy * t) < r) {
            mask[i] = 1;
            hit = true;
          }
        }
        if (hit && !g.masks.has(item.id)) {
          g.masks.set(item.id, mask);
          found = true;
        }
      } else if (!g.whole.has(item.id) && (this.view.touches(item, b, r * 0.5) || this.view.touches(item, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, r * 0.5))) {
        g.whole.add(item.id);
        found = true;
      }
    }
    if (found) this.view.hide([...g.masks.keys(), ...g.whole]);
    this.view.paint();
  }

  private finishErasing(g: Extract<Gesture, { kind: 'eraser' }>) {
    const at = Date.now();
    const gone = {
      at,
      dx: round(clamp(g.dx * 2 || 5, -16, 16)),
      dy: round(clamp(g.dy * 2 || 1, -16, 16))
    };
    this.doc.change(() => {
      for (const id of g.whole) this.doc.set(id, { gone });
      for (const [id, mask] of g.masks) {
        const item = this.doc.get(id);
        if (!item?.pts) continue;
        const runs: { off: boolean; pts: number[] }[] = [];
        for (let i = 0; i < mask.length; i++) {
          const off = mask[i] === 1;
          let run = runs[runs.length - 1];
          if (!run || run.off !== off) {
            const before = run?.pts.slice(-4) ?? [];
            run = { off, pts: off ? before : [] };
            runs.push(run);
          }
          run.pts.push(
            item.pts[i * 4]! + item.x,
            item.pts[i * 4 + 1]! + item.y,
            item.pts[i * 4 + 2]!,
            item.pts[i * 4 + 3]!
          );
        }
        // Slivers go with the rest.
        for (const run of runs) if (!run.off && run.pts.length < 12) run.off = true;
        if (runs.every((run) => run.off)) {
          this.doc.set(id, { gone });
          continue;
        }
        const kept = runs.find((run) => !run.off)!;
        for (const run of runs) {
          if (run === kept || run.pts.length < 8) continue;
          this.doc.add({
            kind: 'ink',
            ink: item.ink,
            size: item.size,
            rot: item.rot,
            z: item.z,
            ...inkFields(run.pts),
            ...(run.off ? { gone } : {})
          });
        }
        this.doc.set(id, inkFields(kept.pts));
      }
    });
    this.view.hide([]);
  }

  private bringBack = () => {
    const id = this.holding?.id;
    this.holding = null;
    if (!id) return;
    const ghost = this.doc.get(id);
    if (!ghost?.gone) return;
    // Pieces erased in 1 pass come back together when they are close.
    const together = new Set([id]);
    const list = this.view.ghosts().filter((g) => g.gone!.at === ghost.gone!.at);
    let grew = true;
    while (grew) {
      grew = false;
      for (const g of list)
        if (!together.has(g.id) && [...together].some((t) => gapBetween(boundsOf(this.doc.get(t)!), boundsOf(g)) < 60)) {
          together.add(g.id);
          grew = true;
        }
    }
    this.doc.change(() => {
      for (const one of together) this.doc.set(one, { gone: null });
    });
    this.gesture = { kind: 'wait' };
    this.say('The ink is back');
  };
  private dropHold() {
    clearTimeout(this.holdTimer);
    this.holding = null;
  }

  private mist(p: Point, b: Point) {
    const g = this.gesture;
    if (g?.kind !== 'spray') return;
    const r = SPRAY / this.view.camera.z;
    for (const ghost of this.view.ghosts())
      if (gapBetween(boundsOf(ghost), { ...b, w: 0, h: 0 }) < r) g.hits.add(ghost.id);
    const now = performance.now();
    for (let i = 0; i < 9; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random()) * SPRAY;
      this.droplets.push({ x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d, r: 0.7 + Math.random() * 1.6, at: now });
    }
  }
  private finishSpraying(g: Extract<Gesture, { kind: 'spray' }>) {
    if (!g.hits.size) return;
    const at = Date.now();
    this.doc.change(() => {
      for (const id of g.hits) this.doc.set(id, { gone: { at, clear: true } });
    });
    this.say('Smudges cleared');
  }
  /** Sprays the whole board. */
  cleanSmudges() {
    const at = Date.now();
    const ghosts = this.view.ghosts();
    this.doc.change(() => {
      for (const { id } of ghosts) this.doc.set(id, { gone: { at, clear: true } });
    });
    return ghosts.length;
  }

  // ---- Shapes, magnets, photos -------------------------------------------------

  private finishShape(g: Extract<Gesture, { kind: 'draw' }>) {
    const far = dist(g.from, g.to) * this.view.camera.z;
    const r = union([g.from, g.to].map((q) => ({ ...q, w: 0, h: 0 })))!;
    if (g.tool === 'arrow') {
      if (far > 12) {
        const id = this.addArrow(g.from, g.to);
        this.setTool('select');
        if (id) this.update({ selection: new Set([id]) });
      }
    } else if (g.tool === 'frame') {
      if (far < 40) return;
      const id = this.doc.add({ kind: 'frame', ink: this.state.ink, x: round(r.x), y: round(r.y), w: round(r.w), h: round(r.h), z: -this.doc.topZ() });
      this.setTool('select');
      this.edit(id);
    } else {
      const click = far < 14;
      const id = this.doc.add({
        kind: 'note',
        shape: 'box',
        ink: this.state.ink,
        x: round(click ? g.from.x - 80 : r.x),
        y: round(click ? g.from.y - 24 : r.y),
        ...(click ? {} : { wrap: round(Math.max(60, r.w)), h: round(Math.max(40, r.h)) })
      });
      this.setTool('select');
      this.edit(id);
    }
  }

  stops_ = () =>
    this.doc
      .live()
      .filter((i) => i.kind === 'magnet')
      .sort((a, b) => (a.stop ?? 0) - (b.stop ?? 0) || (a.id < b.id ? -1 : 1));

  dropMagnet(at: Point) {
    const now = this.stops_();
    if (now.length >= config.limits.walkStopsMax) {
      this.problem(`A walk through has at most ${config.limits.walkStopsMax} magnets. Erase 1 to move on.`);
      return;
    }
    const stop = Math.max(0, ...now.map((m) => m.stop ?? 0)) + 1;
    this.doc.add({ kind: 'magnet', ink: this.state.ink, x: round(at.x - 15), y: round(at.y - 15), w: 30, h: 30, stop });
    this.say(`Magnet ${stop} placed`);
  }

  async pin(files: Iterable<File>, at?: Point) {
    let place = at ?? center(this.view.visible());
    const made: string[] = [];
    for (const file of files) {
      if (!file.type.startsWith('image/')) {
        this.problem(`${file.name} isn’t a photo.`);
        continue;
      }
      try {
        const photo = await this.keepPhoto(file);
        const w = Math.min(320, photo.w);
        const h = (w * photo.h) / photo.w;
        made.push(
          this.doc.add({
            kind: 'photo',
            src: photo.src,
            text: '',
            x: round(place.x - w / 2),
            y: round(place.y - h / 2),
            w: round(w),
            h: round(h),
            rot: round((Math.random() - 0.5) * 5)
          })
        );
        place = { x: place.x + 40, y: place.y + 40 };
      } catch (error) {
        this.problem(error instanceof Error ? error.message : 'The photo couldn’t be added.');
      }
    }
    if (made.length) {
      this.setTool('select');
      this.update({ selection: new Set(made) });
    }
  }

  private canResize = (item: Item) =>
    item.kind === 'photo' || item.kind === 'frame' || item.kind === 'note';
  private resizeBy(g: Extract<Gesture, { kind: 'resize' }>, b: Point) {
    const item = this.doc.get(g.id);
    if (!item) return;
    const d = rotate(b, g.from, -item.rot);
    const w = Math.max(40, g.w + d.x - g.from.x);
    const h = Math.max(24, g.h + d.y - g.from.y);
    this.doc.keepGoing(`resize${g.id}${g.from.x}`, () =>
      this.doc.set(
        g.id,
        item.kind === 'photo'
          ? { w: round(w), h: round((w * g.h) / g.w) }
          : item.kind === 'frame'
            ? { w: round(w), h: round(h) }
            : item.text
              ? { wrap: round(Math.max(40, w - PADDING[item.shape ?? 'none'][0] * 2)) }
              : { wrap: round(w), h: round(h) }
      )
    );
  }

  // ---- Moving and joining --------------------------------------------------------

  private finishMove(g: Extract<Gesture, { kind: 'move' }>, b: Point) {
    if (!g.moved) {
      if (!g.wasSelected) return;
      const item = this.doc.get(g.lead);
      // A second click on a note starts writing.
      if (this.state.selection.size === 1 && item?.kind === 'note' && this.view.camera.z > 0.4) this.edit(g.lead);
      return;
    }
    const dx = b.x - g.from.x;
    const dy = b.y - g.from.y;
    this.view.putDown();
    this.doc.group(() => {
      this.moveBy(g.ids, dx, dy);
      const chosen = [...this.state.selection];
      const s = structure(this.doc.live());
      if (g.target) {
        const up = s.units.get(g.target);
        if (up) {
          for (const id of chosen) {
            const unit = s.units.get(id);
            if (!unit || unit.item.kind === 'magnet') continue;
            moveBranch(this.doc, id, up.id, up.children.filter((c) => c !== unit).length);
            this.besideParent(id, up.id);
          }
          this.say(`Now a branch of ${describe(up)}`);
        }
      } else followBoard(this.doc, chosen);
    });
  }

  /** Something dropped on another thing must not stay on top of it. */
  private besideParent(id: string, parent: string) {
    const s = structure(this.doc.live());
    const up = s.units.get(parent);
    const unit = s.units.get(id);
    if (!up || !unit || gapBetween(boundsOf(up.item), boundsOf(unit.item)) > 4) return;
    let top: Unit = up;
    while (top.parent) top = top.parent;
    if (top.item.auto) return;
    const others = up.children.filter((c) => c !== unit).map((c) => boundsOf(c.item));
    const y = others.length ? Math.max(...others.map((r) => r.y + r.h)) + 14 : up.item.y;
    const x = others.length ? Math.min(...others.map((r) => r.x)) : up.item.x + up.item.w + 58;
    this.moveBy(new Set(branchIds(unit)), x - unit.item.x, y - unit.item.y);
  }

  moveBy(ids: ReadonlySet<string>, dx: number, dy: number) {
    const t = this.doc.meta?.tidy?.t ?? 1;
    this.doc.change(() => {
      for (const id of ids) {
        const item = this.doc.get(id);
        if (!item) continue;
        const p = placeOf(item);
        const next: Place =
          item.kind === 'arrow'
            ? [round(p[0] + dx), round(p[1] + dy), p[2], round(p[3] + dx), round(p[4] + dy)]
            : [round(p[0] + dx), round(p[1] + dy), p[2], p[3], p[4]];
        this.doc.set(id, { ...fieldsAt(item, next), ...homeAfterMove(item, next, t) });
      }
    });
  }

  join(a: string, b: string) {
    if (a === b) return;
    const from = this.doc.get(a);
    const to = this.doc.get(b);
    if (!from || !to) return;
    const p = center(boundsOf(from));
    const q = center(boundsOf(to));
    this.doc.add({
      kind: 'arrow',
      ink: this.state.ink,
      size: 's',
      from: { x: round(p.x), y: round(p.y), id: a },
      to: { x: round(q.x), y: round(q.y), id: b },
      head: true,
      bend: 0
    });
    this.say(`Joined ${this.describe(a)} to ${this.describe(b)}`);
  }

  describe(id: string): string {
    const s = this.view.structure();
    const unit = s.units.get(id);
    const item = this.doc.get(id);
    if (!item) return '';
    if (item.kind === 'arrow') {
      const [a, b] = s.ends.get(id) ?? [null, null];
      return `Arrow from ${a ? describe(a) : 'an open spot'} to ${b ? describe(b) : 'an open spot'}`;
    }
    if (!unit) return item.kind === 'magnet' ? `Magnet ${item.stop}` : 'Mark';
    const parts = [describe(unit)];
    if (item.struck) parts.push('crossed out');
    if (unit.parent) parts.push(`under ${describe(unit.parent)}`);
    if (unit.children.length) parts.push(`${unit.children.length} ${unit.children.length === 1 ? 'branch' : 'branches'}`);
    return parts.join(', ');
  }

  remove() {
    const { selection } = this.state;
    if (!selection.size) return;
    const ids = this.travelers(selection);
    const only = selection.size === 1 ? new Set(selection) : ids;
    // Removing 1 thing leaves its branches; they become loose.
    this.doc.group(() => {
      this.doc.change(() => {
        for (const item of this.doc.live())
          if (item.parent && only.has(item.parent) && !only.has(item.id)) this.doc.set(item.id, { parent: '', link: false });
        this.doc.wipe(only, 6, 1);
      });
    });
    this.say(only.size === 1 ? 'Erased' : `${only.size} things erased`);
    this.update({ selection: new Set() });
  }

  // ---- Writing -------------------------------------------------------------------

  writeAt(p: Point, text = ''): string {
    const { ink, size } = this.state;
    const id = this.doc.add({
      kind: 'note',
      text,
      ink,
      size,
      shape: 'none',
      x: round(p.x - PADDING.none[0]),
      y: round(p.y - TYPE[size].line / 2 - PADDING.none[1])
    });
    this.edit(id);
    return id;
  }

  edit(id: string, all = false) {
    const item = this.doc.get(id);
    if (!item || !this.doc.canEdit || !['note', 'frame', 'photo', 'ink'].includes(item.kind)) return;
    this.stopEditing();
    this.update({ editing: id, selection: new Set([id]), tool: this.state.tool === 'pen' ? 'select' : this.state.tool });
    this.cursor();
    const { field } = this;
    if (field) {
      field.value = item.text;
      field.focus({ preventScroll: true });
      field.setSelectionRange(all ? 0 : item.text.length, item.text.length);
      this.placeField();
    }
    this.reveal(id);
  }
  /** Keeps the hidden text field over the note, so phones scroll to it. */
  private placeField() {
    const { field } = this;
    const item = this.state.editing ? this.doc.get(this.state.editing) : null;
    if (!field || !item) return;
    const p = this.view.toScreen(item);
    field.style.transform = `translate(${clamp(p.x, 0, this.view.width - 20)}px, ${clamp(p.y, 0, this.view.height - 20)}px)`;
    if (field.value !== item.text && document.activeElement !== field) field.value = item.text;
  }
  typed(text: string) {
    const id = this.state.editing;
    if (!id) return;
    this.type(id, text);
  }
  /** Every keystroke reaches the board; a run of them is 1 undo step. */
  type(id: string, text: string) {
    const clean = cleanText(text) ?? '';
    this.doc.keepGoing(`type${id}`, () => this.doc.set(id, { text: clean }));
    const s = this.view.structure();
    let top = s.units.get(id);
    while (top?.parent) top = top.parent;
    if (top?.item.auto) this.doc.keepGoing(`type${id}`, () => followBoard(this.doc, [id]));
  }
  stopEditing() {
    const id = this.state.editing;
    if (!id) return;
    this.update({ editing: null });
    this.doc.keepGoing('', () => {});
    const item = this.doc.get(id);
    if (item && item.kind === 'note' && !item.text.trim() && (item.shape ?? 'none') === 'none' && !item.gone)
      this.doc.discard(id);
    if (document.activeElement === this.field) this.canvas.focus({ preventScroll: true });
  }
  /** Keys in the hidden text field. */
  fieldKey(e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean; preventDefault(): void; nativeEvent?: { isComposing?: boolean } }) {
    const id = this.state.editing;
    const item = id ? this.doc.get(id) : null;
    if (!id || !item || e.nativeEvent?.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.stopEditing();
      this.setTool('select');
      if (!this.doc.get(id)?.gone && this.doc.get(id)) this.update({ selection: new Set([id]) });
      return;
    }
    if (item.kind !== 'note') {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.stopEditing();
      }
      return;
    }
    const s = structure(this.doc.live());
    const unit = s.units.get(id);
    if (e.key === 'Tab' && !e.shiftKey && item.text.trim() && unit) {
      e.preventDefault();
      this.stopEditing();
      this.edit(addBranch(this.doc, id, unit.children.length));
    } else if (e.key === 'Enter' && !e.shiftKey && unit?.parent && item.link) {
      e.preventDefault();
      if (!item.text.trim()) {
        this.stopEditing();
        return;
      }
      const { parent } = unit;
      this.stopEditing();
      this.edit(addBranch(this.doc, parent.id, parent.children.indexOf(unit) + 1));
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      this.stopEditing();
    }
  }
  private caretAt(item: Item, b: Point, extend: boolean) {
    const { field } = this;
    if (!field) return;
    const q = rotate(b, center(item), -item.rot);
    const { ox, oy, laid } = this.textBox(item);
    const line = TYPE[item.size].line;
    const row = laid.lines[clamp(Math.floor((q.y - oy) / line), 0, laid.lines.length - 1)]!;
    let i = 0;
    while (i < row.xs.length - 1 && (row.xs[i]! + row.xs[i + 1]!) / 2 < q.x - ox) i++;
    const at = row.start + i;
    field.setSelectionRange(extend ? field.selectionStart : at, at);
    this.view.paint();
  }
  private textBox(item: Item) {
    const laid = layout(item.text, item.size, item.kind === 'frame' ? Math.max(120, item.w) : item.wrap);
    const shape = item.shape ?? 'none';
    if (item.kind === 'frame') return { ox: item.x + 4, oy: item.y - TYPE[item.size].line - 3, laid };
    const [px, py] = PADDING[shape];
    return { ox: shape === 'none' ? item.x + px : item.x + (item.w - laid.w) / 2, oy: item.y + py, laid };
  }
  private doubleClick = (e: MouseEvent) => {
    if (this.state.walk || !this.doc.canEdit || this.state.tool !== 'select') return;
    const b = this.view.toBoard(this.at(e));
    const hit = this.view.hit(b);
    if (!hit) this.writeAt(b);
    else if (!this.state.editing) this.edit(hit.id);
  };

  // ---- Keyboard --------------------------------------------------------------------

  key = (e: KeyboardEvent) => {
    if (this.state.walk) return;
    const { selection, tool } = this.state;
    const command = e.metaKey || e.ctrlKey;
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === ' ' && !selection.size) {
      this.space = true;
      this.cursor();
      return done();
    }
    if (command) {
      if (e.key.toLowerCase() === 'a') {
        this.setTool('select');
        this.update({ selection: new Set(this.doc.live().map((i) => i.id)) });
        this.say(`${this.state.selection.size} selected`);
        return done();
      }
      if (e.key.toLowerCase() === 'd' && selection.size) {
        this.paste(this.copied());
        return done();
      }
      return;
    }
    if (e.key === 'Tab') {
      // Tab reads through the board. After the last thing, it leaves.
      const rows = rowsOf(this.view.structure());
      if (!rows.length) return;
      const at = rows.findIndex((r) => selection.has(r.id));
      const next = e.shiftKey ? (at < 0 ? -1 : at - 1) : at + 1;
      if (next < 0 || next >= rows.length) {
        this.update({ selection: new Set(), joining: null });
        return;
      }
      if (tool !== 'select') this.setTool('select');
      const { id } = rows[next]!;
      this.update({ selection: new Set([id]) });
      this.reveal(id);
      this.say(`${this.describe(id)}. ${next + 1} of ${rows.length}`);
      return done();
    }
    if (e.key === 'Escape') {
      if (this.gesture) this.abandon();
      this.update({ selection: new Set(), joining: null });
      this.setTool('select');
      return done();
    }
    if (e.key.startsWith('Arrow')) {
      const d = e.shiftKey ? 1 : 10;
      const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0;
      const dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0;
      if (selection.size && this.doc.canEdit) {
        const ids = this.travelers(selection);
        this.doc.keepGoing(`nudge${[...selection].join()}`, () => {
          this.moveBy(ids, dx, dy);
          followBoard(this.doc, [...selection]);
        });
        const only = this.doc.get([...selection][0]!)!;
        this.say(`Moved to ${Math.round(only.x)}, ${Math.round(only.y)}`);
      } else {
        const { camera } = this.view;
        this.view.setCamera({ x: camera.x + (dx * 8) / camera.z, y: camera.y + (dy * 8) / camera.z });
      }
      return done();
    }
    if (e.key === '+' || e.key === '=') return this.zoomBy(1.25), done();
    if (e.key === '-' || e.key === '_') return this.zoomBy(0.8), done();
    if (e.key === '0') return this.zoomTo(1), done();
    if (e.key === '9') return this.fitAll(), done();
    if (!this.doc.canEdit) return;
    const one = selection.size === 1 ? [...selection][0]! : null;
    if (e.key === 'Enter' && one) {
      if (this.state.joining) {
        this.join(this.state.joining, one);
        this.update({ joining: null });
      } else this.edit(one);
      return done();
    }
    if (e.key === 'Enter' && !selection.size) {
      const c = center(this.view.visible());
      this.setTool('select');
      this.writeAt(c);
      return done();
    }
    if (e.key === 'Delete' || e.key === 'Backspace') return this.remove(), done();
    const keys: Record<string, () => void> = {
      '1': () => this.pickInk('black'),
      '2': () => this.pickInk('blue'),
      '3': () => this.pickInk('red'),
      '4': () => this.pickInk('green'),
      v: () => this.setTool('select'),
      p: () => this.setTool('pen'),
      e: () => this.setTool('eraser'),
      s: () => this.setTool('spray'),
      t: () => this.setTool('text'),
      b: () => this.setTool('box'),
      a: () => this.setTool('arrow'),
      f: () => this.setTool('frame'),
      m: () => {
        if (one) {
          const r = boundsOf(this.doc.get(one)!);
          this.dropMagnet({ x: r.x - 6, y: r.y - 6 });
        } else this.setTool('magnet');
      },
      x: () => this.crossOut(),
      j: () => {
        if (!one) return;
        this.update({ joining: one });
        this.say(`Joining from ${this.describe(one)}. Press Tab to choose the other end, then Enter.`);
      }
    };
    const run = keys[e.key.toLowerCase()];
    // Shift T and Shift O belong to tidy and the outline.
    if (run && !e.altKey && !(e.shiftKey && /^[to]$/i.test(e.key))) {
      run();
      done();
    }
  };

  crossOut() {
    const notes = [...this.state.selection].map((id) => this.doc.get(id)).filter((i) => i?.kind === 'note' && i.text);
    const on = notes.some((i) => !i!.struck);
    this.doc.change(() => {
      for (const note of notes) this.doc.set(note!.id, { struck: on });
    });
    if (notes.length) this.say(on ? 'Crossed out' : 'Not crossed out');
  }
  setSize(size: Size) {
    this.doc.change(() => {
      for (const id of this.state.selection) this.doc.set(id, { size });
    });
    this.update({ size });
  }
  setShape(shape: 'none' | 'box' | 'oval') {
    this.doc.change(() => {
      for (const id of this.state.selection) if (this.doc.get(id)?.kind === 'note') this.doc.set(id, { shape });
    });
  }
  undo() {
    this.stopEditing();
    const ids = this.doc.undo();
    this.say(ids.length ? 'Undone' : 'Nothing to undo');
  }
  redo() {
    const ids = this.doc.redo();
    this.say(ids.length ? 'Redone' : 'Nothing to redo');
  }

  // ---- Clipboard ---------------------------------------------------------------------

  copied(): Item[] {
    const ids = this.travelers(this.state.selection);
    for (const item of this.doc.live())
      if (item.kind === 'arrow' && item.from?.id && item.to?.id && ids.has(item.from.id) && ids.has(item.to.id)) ids.add(item.id);
    return this.doc.live().filter((i) => ids.has(i.id));
  }
  copyText(): string {
    return outlineText(structure(this.copied()));
  }
  paste(items: Item[], at?: Point): string[] {
    const all = union(items.map(boundsOf));
    if (!all) return [];
    const ids = new Map(items.map((i) => [i.id, newId()]));
    const dx = at ? at.x - all.x - all.w / 2 : 24;
    const dy = at ? at.y - all.y - all.h / 2 : 24;
    const move = (end: Item['from']) =>
      end && { x: round(end.x + dx), y: round(end.y + dy), ...(end.id && ids.has(end.id) ? { id: ids.get(end.id)! } : {}) };
    this.doc.change(() => {
      const z = this.doc.topZ() + 1;
      [...items]
        .sort((a, b) => a.z - b.z)
        .forEach((item, i) => {
          const { home: _home, gone: _gone, ex: _ex, ...rest } = item;
          this.doc.add({
            ...rest,
            id: ids.get(item.id)!,
            x: round(item.x + dx),
            y: round(item.y + dy),
            z: z + i,
            ...(item.kind === 'arrow' ? { from: move(item.from), to: move(item.to) } : {}),
            ...(item.parent ? { parent: ids.get(item.parent) ?? '', link: ids.has(item.parent) && Boolean(item.link) } : {})
          });
        });
    });
    this.setTool('select');
    this.update({ selection: new Set(ids.values()) });
    return [...ids.values()];
  }
  pasteFrom(data: DataTransfer, at?: Point): boolean {
    if (!this.doc.canEdit) return false;
    const place = at ?? (this.pointerOver ? this.view.toBoard(this.pointer) : center(this.view.visible()));
    const files = [...data.files];
    if (files.length) {
      void this.pin(files, place);
      return true;
    }
    const own = data.getData('application/x-sprawl');
    if (own) {
      try {
        const list = (JSON.parse(own) as unknown[]).map(cleanItem).filter((i) => i !== null && i.kind !== 'meta') as Item[];
        if (list.length) {
          this.paste(list, place);
          return true;
        }
      } catch {
        // Not ours after all; fall through to plain text.
      }
    }
    const text = cleanText(data.getData('text/plain'), 60_000)?.trimEnd();
    if (!text) return false;
    const list = parseList(text);
    if (list) {
      const made = plantList(this.doc, list, place);
      this.setTool('select');
      this.update({ selection: new Set(made) });
      this.say(`${made.length} lines are now a map`);
      const all = union(made.map((id) => boundsOf(this.doc.get(id)!)))!;
      void this.flyTo(this.view.fit(all, 70, this.view.camera.z), 500);
    } else {
      const id = this.doc.add({ kind: 'note', text: text.slice(0, config.limits.charactersPerNote), ink: this.state.ink, size: this.state.size, shape: 'none', x: round(place.x), y: round(place.y) });
      this.setTool('select');
      this.update({ selection: new Set([id]) });
    }
    return true;
  }

  // ---- Tidy --------------------------------------------------------------------------

  /** Glides everything to a point between the mess and the tidy board. */
  private glideTo(homes: Map<string, { mess: Place; tidy: Place }>, from: Map<string, Place>, t0: number, t1: number, camera: Camera | null, finish: () => void) {
    this.stopMoving();
    const target = (id: string) => between(homes.get(id)!, t1);
    if (reducedMotion()) {
      finish();
      if (camera) this.view.setCamera(camera);
      return;
    }
    const start = { ...this.view.camera };
    const trip = camera ? travel(start, camera, this.view.width, this.view.height) : null;
    this.view.startGlide(homes.keys(), from, Math.max(start.z, camera?.z ?? 0));
    this.update({ tidying: true });
    const began = performance.now();
    const ends = new Map([...homes.keys()].map((id) => [id, target(id)]));
    const tick = (now: number) => {
      const raw = clamp((now - began) / config.timing.tidyGlideMs, 0, 1);
      const e = raw < 0.5 ? 4 * raw ** 3 : 1 - (-2 * raw + 2) ** 3 / 2;
      const places = new Map<string, Place>();
      for (const [id, end] of ends) {
        const begin = from.get(id)!;
        places.set(id, begin.map((v, i) => v + (end[i]! - v) * e) as Place);
      }
      if (trip) this.view.setCamera({ ...trip.at(raw) });
      this.view.moveGlide(places, t0 + (t1 - t0) * e);
      this.update({ tidyT: t0 + (t1 - t0) * e });
      if (raw < 1) this.moving = requestAnimationFrame(tick);
      else {
        this.moving = 0;
        finish();
        this.view.endGlide();
        this.update({ tidying: false, tidyT: null });
      }
    };
    this.moving = requestAnimationFrame(tick);
  }

  /** What the rail, the markers, and the tidy strip cover at the bottom. */
  private get dockSpace() {
    return this.view.width < 600 ? 190 : 150;
  }

  tidy(kind: TidyKind) {
    if (!this.doc.canEdit || this.state.tidying) return;
    this.stopEditing();
    const { selection } = this.state;
    const chosen = selection.size > 1 ? this.travelers(selection) : null;
    const live = this.doc.live();
    const meta = this.doc.meta?.tidy;
    // Choosing another layout tidies the same things again.
    const again = meta && !chosen ? live.filter((i) => i.home) : [];
    const items = chosen
      ? live.filter((i) => chosen.has(i.id))
      : again.length && again.length < live.length * 0.98 && live.length - again.length > 3
        ? again
        : live;
    if (items.length < 2) {
      this.problem('There’s nothing to tidy yet. Add a few things first.');
      return;
    }
    const inside = new Set(items.map((i) => i.id));
    const plan = planTidy(items, kind, live.filter((i) => !inside.has(i.id)), (this.view.width - 60) / Math.max(200, this.view.height - this.dockSpace - 50));
    const from = new Map(items.map((i) => [i.id, placeOf(i)]));
    const all = union(items.map((i) => boundsOf({ ...i, ...fieldsAt(i, plan.homes.get(i.id)!.tidy) })))!;
    const camera = this.view.fit(all, this.view.width < 600 ? 18 : 50, 1.1, { top: 50, bottom: this.dockSpace });
    // The timeline's own line fades in at its new place.
    if (this.doc.meta) this.doc.meta.tidy = { ...plan.state, t: meta?.t ?? 0 };
    this.glideTo(plan.homes, from, meta?.kind === kind ? meta.t : 0, 1, camera, () => {
      if (this.doc.meta) this.doc.meta.tidy = meta ?? null;
      applyTidy(this.doc, plan);
      // Makes room for the slider.
      this.update({ selection: new Set() });
      this.say(`Tidied into ${kind === 'map' ? 'a map' : kind === 'columns' ? 'columns' : 'a timeline'}. ${items.length} things moved.`);
    });
  }

  private sliderHomes: Map<string, { mess: Place; tidy: Place }> | null = null;
  /** Follows the slider without saving yet. */
  slide(t: number) {
    if (!this.sliderHomes) {
      const list = this.doc.live().filter((i) => i.home);
      if (!list.length) return;
      this.sliderHomes = new Map(list.map((i) => [i.id, i.home!]));
      this.view.startGlide(this.sliderHomes.keys(), new Map(list.map((i) => [i.id, placeOf(i)])));
    }
    const places = new Map<string, Place>();
    for (const [id, home] of this.sliderHomes) places.set(id, between(home, t));
    this.view.moveGlide(places, t);
    this.update({ tidyT: t });
  }
  slideEnd() {
    const t = this.state.tidyT;
    if (!this.sliderHomes || t === null) return;
    this.sliderHomes = null;
    settleAt(this.doc, t);
    this.view.endGlide();
    this.update({ tidyT: null });
    this.say(t === 0 ? 'The mess is back' : `${Math.round(t * 100)}% tidy`);
  }
  /** Puts everything back exactly where it was. */
  untidy(to: 0 | 1 = 0) {
    const list = this.doc.live().filter((i) => i.home);
    if (!list.length || this.state.tidying) return;
    const homes = new Map(list.map((i) => [i.id, i.home!]));
    const all = union(list.map((i) => boundsOf({ ...i, ...fieldsAt(i, between(i.home!, to)) })))!;
    this.glideTo(
      homes,
      new Map(list.map((i) => [i.id, placeOf(i)])),
      this.doc.meta?.tidy?.t ?? 1,
      to,
      this.view.fit(all, this.view.width < 600 ? 18 : 50, 1.1, { top: 50, bottom: this.dockSpace }),
      () => {
        settleAt(this.doc, to);
        this.say(to ? 'Tidy again' : 'The mess is back');
      }
    );
  }
  keep() {
    keepTidy(this.doc);
  }

  // ---- Walk through -------------------------------------------------------------------

  private stopCamera(id: string): Camera {
    const magnet = this.doc.get(id)!;
    const s = this.view.structure();
    const unit = s.owner.get(id);
    const c = center(magnet);
    let area: Rect;
    if (unit && unit.id !== id) {
      const near = [unit, ...unit.children, ...(unit.parent && unit.parent.item.kind !== 'frame' && unit.parent.children.length < 9 ? [unit.parent, ...unit.parent.children] : [])]
        .map((u) => boundsOf(this.doc.get(u.id)!))
        .filter((r) => gapBetween(r, boundsOf(magnet)) < 420);
      area = union([boundsOf(magnet), ...near])!;
    } else {
      const near = this.view.within(grow({ ...c, w: 0, h: 0 }, 260), true).filter((i) => i.kind !== 'arrow' && i.kind !== 'frame');
      area = union([boundsOf(magnet), ...near.map(boundsOf)])!;
    }
    const least = { w: 420, h: 260 };
    area = grow(area, 24);
    if (area.w < least.w) area = { ...area, x: area.x - (least.w - area.w) / 2, w: least.w };
    if (area.h < least.h) area = { ...area, y: area.y - (least.h - area.h) / 2, h: least.h };
    return this.view.fit(area, this.view.width < 600 ? 14 : 60, 2, { top: 0, bottom: 60 });
  }
  private beforeWalk: Camera | null = null;
  startWalk() {
    const stops = this.stops_().map((m) => m.id);
    const { walkStopsMin } = config.limits;
    if (stops.length < walkStopsMin) {
      const missing = walkStopsMin - stops.length;
      this.problem(`Put ${missing} more ${missing === 1 ? 'magnet' : 'magnets'} on the board to walk through it.`);
      if (this.doc.canEdit) this.setTool('magnet');
      return;
    }
    this.stopEditing();
    this.beforeWalk = { ...this.view.camera };
    this.update({ selection: new Set(), walk: { stops, at: 0 } });
    this.goTo(0);
  }
  goTo(at: number) {
    const { walk } = this.state;
    if (!walk) return;
    if (at >= walk.stops.length) return this.endWalk();
    const next = Math.max(0, at);
    this.update({ walk: { ...walk, at: next } });
    const id = walk.stops[next]!;
    if (!this.doc.get(id) || this.doc.get(id)!.gone) return;
    const unit = this.view.structure().owner.get(id);
    this.say(`Stop ${next + 1} of ${walk.stops.length}${unit && unit.id !== id ? `: ${describe(unit)}` : ''}`);
    void this.flyTo(this.stopCamera(id));
  }
  endWalk() {
    this.update({ walk: null });
    if (this.beforeWalk) void this.flyTo(this.beforeWalk, 700);
    this.beforeWalk = null;
    this.cursor();
  }
  private finishSwipe(g: Extract<Gesture, { kind: 'swipe' }>, p: Point) {
    const at = this.state.walk?.at ?? 0;
    const dx = p.x - g.from.x;
    if (dx > 40) this.goTo(at - 1);
    else if (dx < -40 || Math.abs(dx) < 10) this.goTo(p.x < this.view.width * 0.25 && Math.abs(dx) < 10 ? at - 1 : at + 1);
  }

  // ---- Other people ----------------------------------------------------------------------

  /** Makes changes from other people move instead of jump. */
  private playBack(ids: Set<string>) {
    if (reducedMotion() || ids.size > 80) return;
    const now = performance.now();
    let wait = 0;
    for (const id of ids) {
      const item = this.doc.get(id);
      if (!item || item.gone) continue;
      const seen = this.seen.get(id);
      const place = placeOf(item);
      if (!seen && item.kind === 'ink') {
        const ms = clamp((item.pts!.length / 4) * 9, 160, 1100);
        this.arriving.set(id, { at: now + wait, ms });
        wait += ms * 0.8;
      } else if (seen && item.kind !== 'arrow' && (seen[0] !== place[0] || seen[1] !== place[1]))
        this.sliding.set(id, { from: seen, at: now });
      this.seen.set(id, place);
    }
    if (this.arriving.size || this.sliding.size) queueMicrotask(() => this.view.hide([...this.arriving.keys(), ...this.sliding.keys()]));
  }
  private seen = new Map<string, Place>();
  /** Remembers where everything is, before sharing starts. */
  remember() {
    this.seen.clear();
    for (const item of this.doc.live()) this.seen.set(item.id, placeOf(item));
  }
  rememberOwn(ids: Iterable<string>) {
    for (const id of ids) {
      const item = this.doc.get(id);
      if (item) this.seen.set(id, placeOf(item));
    }
  }
  setPeers(peers: Omit<Peer, 'since'>[]) {
    const now = performance.now();
    this.peers = peers.map((p) => ({ ...p, since: now }));
    this.view.paint();
  }

  // ---- Everything painted on top -----------------------------------------------------------

  private overlay = (ctx: CanvasRenderingContext2D, view: View): boolean => {
    const { camera, dpr } = view;
    const k = camera.z * dpr;
    const px = 1 / camera.z;
    const { selection, editing, tool, ink } = this.state;
    const now = performance.now();
    let again = false;
    const accent = config.colors.ink.blue;

    if (this.arriving.size || this.sliding.size) {
      let finished = false;
      for (const [id, { at, ms }] of this.arriving) {
        const item = this.doc.get(id);
        const t = (now - at) / ms;
        if (!item?.pts || item.gone || t >= 1) {
          this.arriving.delete(id);
          finished = true;
        }
        if (item?.pts && !item.gone && t > 0) {
          const n = Math.max(2, Math.round((item.pts.length / 4) * Math.min(1, t)));
          const pts = item.pts.slice(0, n * 4);
          for (let i = 0; i < pts.length; i += 4) {
            pts[i]! += item.x;
            pts[i + 1]! += item.y;
          }
          paintStroke(ctx, { pts, nib: nibFor(item), ink: item.ink, seed: 0.5 }, k);
        }
      }
      for (const [id, { from, at }] of this.sliding) {
        const item = this.doc.get(id);
        const t = clamp((now - at) / 650, 0, 1);
        if (!item || item.gone || t >= 1) {
          this.sliding.delete(id);
          finished = true;
        }
        if (item && !item.gone) {
          const e = 1 - (1 - t) ** 3;
          view.paintLoose({ ...item, x: from[0] + (item.x - from[0]) * e, y: from[1] + (item.y - from[1]) * e }, ctx, k);
        }
      }
      if (finished) queueMicrotask(() => view.hide([...this.arriving.keys(), ...this.sliding.keys()]));
      again = true;
    }

    const g = this.gesture;
    const by = g?.kind === 'move' && g.moved ? view.liftBy : { x: 0, y: 0 };
    ctx.lineWidth = 1.6 * px;
    ctx.strokeStyle = accent;
    if (!view.gliding)
      for (const id of selection) {
        const item = this.doc.get(id);
        if (!item || (id === editing && item.kind === 'note' && !(item.shape && item.shape !== 'none'))) continue;
        ctx.save();
        ctx.translate(by.x, by.y);
        if (item.kind === 'arrow') {
          const r = grow(view.boundsNow(id) ?? boundsOf(item), 0);
          ctx.setLineDash([5 * px, 4 * px]);
          ctx.strokeRect(r.x, r.y, r.w, r.h);
        } else {
          const c = center(item);
          ctx.translate(c.x, c.y);
          ctx.rotate((item.rot * Math.PI) / 180);
          const m = 5 * px;
          ctx.strokeRect(-item.w / 2 - m, -item.h / 2 - m, item.w + m * 2, item.h + m * 2);
          if (selection.size === 1 && this.canResize(item) && this.doc.canEdit) {
            ctx.fillStyle = '#fff';
            const s = 9 * px;
            ctx.fillRect(item.w / 2 + m - s / 2, item.h / 2 + m - s / 2, s, s);
            ctx.strokeRect(item.w / 2 + m - s / 2, item.h / 2 + m - s / 2, s, s);
          }
        }
        ctx.restore();
      }
    const outline = (id: string | null) => {
      const item = id ? this.doc.get(id) : null;
      if (!item) return;
      const r = grow(boundsOf(item), 8 * px);
      ctx.lineWidth = 3 * px;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    };
    if (g?.kind === 'move') outline(g.target);
    if (this.state.joining) {
      outline(this.state.joining);
      const other = [...selection][0];
      if (other && other !== this.state.joining) {
        const a = center(boundsOf(this.doc.get(this.state.joining)!));
        const b = center(boundsOf(this.doc.get(other)!));
        ctx.setLineDash([7 * px, 5 * px]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    if (g?.kind === 'pen') {
      if (g.straight) {
        const s = g.straight;
        const item: Item = 'rect' in s
          ? { id: 'live', kind: 'note', ...s.rect, rot: 0, z: 0, ink, size: 'm', text: '', shape: s.kind }
          : { id: 'live', kind: 'arrow', x: 0, y: 0, w: 0, h: 0, rot: 0, z: 0, ink, size: 's', text: '', from: s.from, to: s.to, head: s.kind === 'arrow' };
        view.paintLoose(item, ctx, k);
      } else if (!this.holding)
        paintStroke(ctx, { pts: strokeFrom(g.samples.length > 1 ? g.samples : [g.samples[0]!, { ...g.samples[0]!, x: g.samples[0]!.x + 0.1 }], g.pressure), nib: this.nib, ink, seed: 0.5 }, k);
    } else if (g?.kind === 'draw') {
      const r = union([g.from, g.to].map((q) => ({ ...q, w: 0, h: 0 })))!;
      const base = { id: 'live', rot: 0, z: 0, ink, text: '' };
      if (g.tool === 'arrow') view.paintLoose({ ...base, kind: 'arrow', x: 0, y: 0, w: 0, h: 0, size: 's', from: g.from, to: g.to }, ctx, k);
      else if (r.w > 4 && r.h > 4) view.paintLoose({ ...base, kind: g.tool === 'frame' ? 'frame' : 'note', shape: 'box', size: 'm', ...r }, ctx, k);
    } else if (g?.kind === 'marquee') {
      const r = union([g.from, g.to].map((q) => ({ ...q, w: 0, h: 0 })))!;
      ctx.fillStyle = 'rgb(11 63 166 / 0.07)';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.lineWidth = px;
      ctx.strokeStyle = accent;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    } else if (g?.kind === 'eraser') {
      for (const id of g.whole) {
        const item = this.doc.get(id);
        if (item) view.paintLoose({ ...item, gone: { at: Date.now(), dx: g.dx * 2, dy: g.dy * 2 } }, ctx, k);
      }
      for (const [id, mask] of g.masks) {
        const item = this.doc.get(id);
        if (!item?.pts) continue;
        const nib = nibFor(item);
        let run: number[] = [];
        let off = mask[0] === 1;
        const paint = () => {
          if (run.length >= 8) {
            if (off) {
              paintStroke(ctx, { pts: run, nib: nib * 2.6, ink: item.ink, seed: 0.3 }, k, 0.05);
              paintStroke(ctx, { pts: run, nib, ink: item.ink, seed: 0.3 }, k, 0.1);
            } else paintStroke(ctx, { pts: run, nib, ink: item.ink, seed: 0.3 }, k);
          }
        };
        ctx.save();
        if (item.rot) {
          const c = center(item);
          ctx.translate(c.x, c.y);
          ctx.rotate((item.rot * Math.PI) / 180);
          ctx.translate(-c.x, -c.y);
        }
        for (let i = 0; i < mask.length; i++) {
          const is = mask[i] === 1;
          const point = [item.pts[i * 4]! + item.x, item.pts[i * 4 + 1]! + item.y, item.pts[i * 4 + 2]!, item.pts[i * 4 + 3]!];
          if (is !== off) {
            run.push(...point);
            paint();
            run = [];
            off = is;
          }
          run.push(...point);
        }
        paint();
        ctx.restore();
      }
    }

    if (editing) again = this.paintCaret(ctx, px) || again;

    // From here on, in window pixels.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.droplets = this.droplets.filter((d) => now - d.at < 520);
    for (const d of this.droplets) {
      ctx.fillStyle = `rgb(120 150 168 / ${0.5 * (1 - (now - d.at) / 520)})`;
      ctx.beginPath();
      ctx.arc(d.x, d.y + ((now - d.at) / 520) * 5, d.r, 0, 7);
      ctx.fill();
    }
    if (this.droplets.length) again = true;
    if (this.holding) {
      const t = clamp((now - this.holding.at) / config.timing.smudgeHoldMs, 0, 1);
      ctx.strokeStyle = config.colors.ink.black;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(this.pointer.x, this.pointer.y, 22, -Math.PI / 2, -Math.PI / 2 + t * Math.PI * 2);
      ctx.stroke();
      again = true;
    } else if ((this.pointerOver || g?.kind === 'eraser' || g?.kind === 'spray') && this.doc.canEdit && !this.space && !this.state.walk) {
      const { x, y } = this.pointer;
      if (tool === 'pen') {
        ctx.fillStyle = config.colors.ink[ink];
        ctx.beginPath();
        ctx.arc(x, y, Math.max(2, (this.nib * camera.z) / 2), 0, 7);
        ctx.fill();
      } else if (tool === 'eraser') {
        // The felt block, seen from above.
        ctx.fillStyle = '#2A2E33';
        ctx.fillRect(x - 26, y - 13, 52, 26);
        ctx.fillStyle = '#5E6870';
        ctx.fillRect(x - 26, y + 6, 52, 7);
      } else if (tool === 'spray') {
        ctx.strokeStyle = config.colors.quiet;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 5]);
        ctx.beginPath();
        ctx.arc(x, y, SPRAY, 0, 7);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    for (const peer of this.peers) again = this.paintPeer(ctx, peer, now) || again;
    return again;
  };

  private paintCaret(ctx: CanvasRenderingContext2D, px: number): boolean {
    const item = this.doc.get(this.state.editing!);
    const { field } = this;
    if (!item || !field || (item.kind !== 'note' && item.kind !== 'frame')) return false;
    const { ox, oy, laid } = this.textBox(item);
    const line = TYPE[item.size].line;
    const { scale } = TYPE[item.size];
    const spot = (index: number) => {
      let r = 0;
      laid.lines.forEach((row, i) => {
        if (index >= row.start) r = i;
      });
      const row = laid.lines[r]!;
      const at = Array.from(row.text.slice(0, index - row.start)).length;
      return { r, x: row.xs[Math.min(at, row.xs.length - 1)] ?? 0 };
    };
    const a = spot(Math.min(field.selectionStart, item.text.length));
    const b = spot(Math.min(field.selectionEnd, item.text.length));
    ctx.save();
    const c = center(item);
    ctx.translate(c.x, c.y);
    ctx.rotate((item.rot * Math.PI) / 180);
    ctx.translate(-c.x, -c.y);
    if (field.selectionStart !== field.selectionEnd) {
      ctx.fillStyle = 'rgb(11 63 166 / 0.18)';
      for (let r = a.r; r <= b.r; r++) {
        const x1 = r === a.r ? a.x : 0;
        const x2 = r === b.r ? b.x : laid.lines[r]!.w;
        ctx.fillRect(ox + x1, oy + r * line, Math.max(3, x2 - x1), line);
      }
    } else if (reducedMotion() || Math.floor(performance.now() / 530) % 2 === 0) {
      ctx.fillStyle = config.colors.ink.blue;
      ctx.fillRect(ox + b.x - px, oy + b.r * line + 1.4 * scale, Math.max(1.6 * scale, 2 * px), 19 * scale);
    }
    ctx.restore();
    return !reducedMotion();
  }

  /** Replays another person's pointer a moment late, so it never jumps. */
  private paintPeer(ctx: CanvasRenderingContext2D, peer: Peer, now: number): boolean {
    const { trail } = peer;
    if (!trail.length) return false;
    const span = trail[trail.length - 1]![2];
    const t = Math.min(now - peer.since, span);
    let i = 0;
    while (i < trail.length - 1 && trail[i + 1]![2] < t) i++;
    const a = trail[i]!;
    const b = trail[Math.min(i + 1, trail.length - 1)]!;
    const f = b[2] > a[2] ? clamp((t - a[2]) / (b[2] - a[2]), 0, 1) : 1;
    const at = { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f };
    const last = this.peerSpots.get(peer.id);
    const spot = last && !reducedMotion() ? { x: last.x + (at.x - last.x) * 0.22, y: last.y + (at.y - last.y) * 0.22 } : at;
    this.peerSpots.set(peer.id, spot);
    const p = this.view.toScreen(spot);
    ctx.fillStyle = config.colors.ink[peer.ink];
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    // A marker tip, pointing at the spot.
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + 5, p.y + 15);
    ctx.lineTo(p.x + 14, p.y + 7);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    ctx.font = `600 12px ${config.fonts.interface}`;
    const name = peer.name.slice(0, 24);
    const w = ctx.measureText(name).width;
    ctx.fillRect(p.x + 12, p.y + 13, w + 12, 20);
    ctx.fillStyle = '#fff';
    ctx.fillText(name, p.x + 18, p.y + 27);
    return t < span || Math.hypot(spot.x - at.x, spot.y - at.y) > 0.4;
  }
  private peerSpots = new Map<string, Point>();
}

/** For tests and starting text: the size a note will have. */
export function measured(item: Item): Item {
  const copy = { ...item };
  fitNote(copy);
  return copy;
}
