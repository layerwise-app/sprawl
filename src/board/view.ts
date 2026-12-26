/**
 * Paints the board on a canvas.
 *
 * Resting things are painted once into a scene picture that is a little larger
 * than the window. Moving the view slides that picture and paints only the new
 * edges. Things being dragged are lifted into a picture of their own, and
 * things that glide when tidying are cut out as sprites, so a full board stays
 * smooth.
 */
import { config } from '../config';
import type { Doc } from './doc';
import {
  boundsOf,
  center,
  clamp,
  distanceToSegment,
  grow,
  lerp,
  overlaps,
  rotate,
  union
} from './geometry';
import {
  arrowPath,
  branchStrokes,
  draw,
  INK_ALPHA,
  nibFor,
  pointOn,
  streak,
  type InkStroke
} from './ink';
import { structure, type Structure } from './structure';
import { fieldsAt, titleOf } from './tidy';
import type { Ink, Item, Place, Point, Rect } from './types';

export type Camera = { x: number; y: number; z: number };
type Batch = { nib: number; ink: Ink; strokes: InkStroke[] };
type Painted = {
  item: Item;
  batches: Batch[];
  typed: ReturnType<typeof draw>['typed'];
  bounds: Rect;
  paths: Map<string, { path: Path2D; width: number }>;
};
type Edge = { from: string; to: string; ink: Ink; strong: boolean; wide?: boolean };
type Sprite = { page: HTMLCanvasElement; x: number; y: number; w: number; h: number; ox: number; oy: number };

export const MIN_ZOOM = 0.08;
export const MAX_ZOOM = 4;
const MARGIN = 220;
const { colors } = config;

/** Paints strokes that aren't cached, such as the one being drawn. */
export function paintStroke(
  ctx: CanvasRenderingContext2D,
  stroke: InkStroke,
  scale: number,
  alpha = INK_ALPHA
) {
  const { width, lines } = streak(stroke, stroke.nib * scale);
  ctx.beginPath();
  for (const line of lines) {
    ctx.moveTo(line[0]!, line[1]!);
    for (let i = 2; i < line.length; i += 2) ctx.lineTo(line[i]!, line[i + 1]!);
  }
  ctx.globalAlpha = alpha;
  ctx.lineWidth = width;
  ctx.strokeStyle = colors.ink[stroke.ink];
  ctx.stroke();
  ctx.globalAlpha = 1;
}

export class View {
  camera: Camera = { x: 0, y: 0, z: 1 };
  width = 0;
  height = 0;
  dpr = 1;
  private ctx: CanvasRenderingContext2D;
  private scene: HTMLCanvasElement;
  private spare: HTMLCanvasElement;
  private sceneCamera: Camera = { x: 0, y: 0, z: 0 };
  private painted = new Map<string, Painted>();
  private order: Painted[] = [];
  private orderStale = true;
  private frame = 0;
  private resharpen = 0;
  private photos = new Map<string, HTMLImageElement | 'loading' | 'missing'>();
  /** Hidden from the scene because something else paints them. */
  private lifted = new Set<string>();
  private lift: {
    picture: HTMLCanvasElement;
    at: Rect;
    z: number;
    arrows: Item[];
    ids: Set<string>;
  } | null = null;
  liftBy = { x: 0, y: 0 };
  private glide: {
    places: Map<string, Place>;
    sprites: Map<string, Sprite>;
    t: number;
    z: number;
  } | null = null;
  private cachedStructure: { revision: number; s: Structure } | null = null;
  private edges: Edge[] = [];
  private arrowsOn = new Map<string, Set<string>>();
  /** Paints on top of the board: selection, live strokes, other people. */
  overlay: (ctx: CanvasRenderingContext2D, view: View) => boolean | void = () => {};
  onCamera: () => void = () => {};
  photoAddress: (src: string) => Promise<string | null> = async (src) =>
    src.startsWith('/') ? src : null;
  /** Frame times for the speed check. */
  timings: number[] | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly doc: Doc
  ) {
    this.ctx = canvas.getContext('2d', { alpha: true })!;
    this.scene = document.createElement('canvas');
    this.spare = document.createElement('canvas');
    this.resize();
    for (const { item } of doc.recs.values()) this.refresh(item.id, false);
    this.updateEdges();
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.resharpen);
    for (const c of [this.scene, this.spare]) c.width = c.height = 0;
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = Math.max(1, r.width);
    this.height = Math.max(1, r.height);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    for (const c of [this.scene, this.spare]) {
      c.width = Math.round((this.width + MARGIN * 2) * this.dpr);
      c.height = Math.round((this.height + MARGIN * 2) * this.dpr);
    }
    this.sceneCamera.z = 0;
    this.paint();
  }

  toBoard = (p: Point): Point => ({
    x: p.x / this.camera.z + this.camera.x,
    y: p.y / this.camera.z + this.camera.y
  });
  toScreen = (p: Point): Point => ({
    x: (p.x - this.camera.x) * this.camera.z,
    y: (p.y - this.camera.y) * this.camera.z
  });
  visible = (): Rect => ({
    x: this.camera.x,
    y: this.camera.y,
    w: this.width / this.camera.z,
    h: this.height / this.camera.z
  });

  setCamera(next: Partial<Camera>) {
    Object.assign(this.camera, next);
    this.camera.z = clamp(this.camera.z, MIN_ZOOM, MAX_ZOOM);
    this.paint();
    this.onCamera();
  }
  zoomAt(p: Point, z: number) {
    const before = this.toBoard(p);
    const next = clamp(z, MIN_ZOOM, MAX_ZOOM);
    this.setCamera({
      z: next,
      x: before.x - p.x / next,
      y: before.y - p.y / next
    });
  }
  /** The camera that shows a part of the board with room around it. */
  fit(r: Rect, pad = 56, most = 1.25, inset = { top: 40, bottom: 40 }): Camera {
    const w = Math.max(40, this.width - pad * 2);
    const h = Math.max(40, this.height - pad * 2 - inset.top - inset.bottom);
    const z = clamp(Math.min(w / Math.max(1, r.w), h / Math.max(1, r.h)), MIN_ZOOM, most);
    return {
      z,
      x: r.x + r.w / 2 - this.width / 2 / z,
      y: r.y + r.h / 2 - (this.height + inset.top - inset.bottom) / 2 / z
    };
  }
  contentBounds(): Rect | null {
    return union(this.sorted().filter((p) => !p.item.gone).map((p) => p.bounds));
  }

  structure(): Structure {
    if (this.cachedStructure?.revision !== this.doc.revision)
      this.cachedStructure = {
        revision: this.doc.revision,
        s: structure(this.doc.live())
      };
    return this.cachedStructure.s;
  }

  // ---- What is on the board ------------------------------------------------

  private showsGhost = (item: Item) =>
    Boolean(
      item.gone &&
      !item.gone.clear &&
      Date.now() - item.gone.at < config.timing.smudgeMinutes * 60_000
    );

  private refresh(id: string, follow = true) {
    const item = this.doc.get(id);
    const old = this.painted.get(id);
    if (old?.item.kind === 'arrow')
      for (const end of [old.item.from, old.item.to])
        if (end?.id) this.arrowsOn.get(end.id)?.delete(id);
    if (!item || item.kind === 'meta' || (item.gone && !this.showsGhost(item))) {
      if (old) {
        this.painted.delete(id);
        this.orderStale = true;
      }
    } else {
      this.painted.set(id, this.prepare(item, this.doc.get));
      this.orderStale = true;
      if (item.kind === 'arrow')
        for (const end of [item.from, item.to])
          if (end?.id) {
            const set = this.arrowsOn.get(end.id) ?? new Set();
            this.arrowsOn.set(end.id, set.add(id));
          }
    }
    if (follow) for (const arrow of this.arrowsOn.get(id) ?? []) if (arrow !== id) this.refresh(arrow, false);
  }

  private prepare(item: Item, get: (id: string) => Item | undefined): Painted {
    const { strokes, typed } = draw(item, get);
    const batches: Batch[] = [];
    for (const stroke of strokes) {
      const last = batches[batches.length - 1];
      if (last && last.nib === stroke.nib && last.ink === stroke.ink)
        last.strokes.push(stroke);
      else batches.push({ nib: stroke.nib, ink: stroke.ink, strokes: [stroke] });
    }
    let bounds: Rect;
    if (item.kind === 'arrow') {
      const [a, m, b] = arrowPath(item, get);
      bounds = grow(union([a, pointOn([a, m, b], 0.5), b].map((p) => ({ ...p, w: 0, h: 0 })))!, 14);
    } else bounds = grow(boundsOf(item), item.kind === 'frame' ? 8 : 6);
    if (item.kind === 'frame') bounds = { ...bounds, y: bounds.y - 80, h: bounds.h + 80 };
    if (item.gone) bounds = grow(bounds, 24);
    return { item, batches, typed, bounds, paths: new Map() };
  }

  private sorted(): Painted[] {
    if (this.orderStale) {
      this.order = [...this.painted.values()].sort(
        (a, b) => a.item.z - b.item.z || (a.item.id < b.item.id ? -1 : 1)
      );
      this.orderStale = false;
    }
    return this.order;
  }

  /** Call when items changed. */
  changed(ids: Iterable<string>) {
    const dirty: Rect[] = [];
    const own = [...ids];
    const list = new Set(own);
    for (const id of own) for (const arrow of this.arrowsOn.get(id) ?? []) list.add(arrow);
    for (const id of list) {
      const before = this.painted.get(id);
      if (before) dirty.push(before.bounds);
    }
    for (const id of list) this.refresh(id, false);
    for (const id of list) {
      const after = this.painted.get(id);
      if (after) dirty.push(after.bounds);
    }
    const old = this.edges;
    this.updateEdges();
    if (old.length || this.edges.length)
      for (const edge of [...old, ...this.edges])
        if (list.has(edge.from) || list.has(edge.to) || list.has('board'))
          dirty.push(this.edgeBounds(edge));
    if (dirty.length > 60) this.sceneCamera.z = 0;
    else for (const r of dirty) this.repaint(r);
    this.paint();
  }

  private updateEdges() {
    const edges: Edge[] = [];
    const tidy = this.doc.meta?.tidy;
    const arrows = new Set<string>();
    for (const { item } of this.painted.values())
      if (item.kind === 'arrow' && !item.gone && item.from?.id && item.to?.id)
        arrows.add(`${item.from.id}>${item.to.id}`);
    for (const { item } of this.painted.values())
      if (item.link && item.parent && !item.gone && !arrows.has(`${item.parent}>${item.id}`)) {
        const up = this.doc.get(item.parent);
        if (up && !up.gone) edges.push({ from: up.id, to: item.id, ink: item.ink, strong: true });
      }
    if (tidy?.kind === 'map' && tidy.t > 0) {
      const s = this.structure();
      const title = titleOf(s);
      for (const unit of s.units.values()) {
        const up = unit.parent ?? (title && unit !== title ? title : null);
        if (!up || unit.item.link || !unit.item.home || unit.via === 'arrow' || up.item.kind === 'frame') continue;
        if (!arrows.has(`${up.id}>${unit.id}`))
          edges.push({ from: up.id, to: unit.id, ink: 'black', strong: false, wide: up === title });
      }
    }
    this.edges = edges;
  }
  private rectOf(id: string): Rect | null {
    const item = this.doc.get(id);
    if (!item) return null;
    const place = this.glide?.places.get(id);
    if (place) return boundsOf({ ...item, ...fieldsAt(item, place) });
    const r = boundsOf(item);
    return this.lift?.ids.has(id) ? { ...r, x: r.x + this.liftBy.x, y: r.y + this.liftBy.y } : r;
  }
  private edgeBounds(edge: Edge): Rect {
    return grow(union([this.rectOf(edge.from)!, this.rectOf(edge.to)!].filter(Boolean)) ?? { x: 0, y: 0, w: 0, h: 0 }, 10);
  }
  private paintEdge(ctx: CanvasRenderingContext2D, edge: Edge, scale: number, t: number) {
    const a = this.rectOf(edge.from);
    const b = this.rectOf(edge.to);
    if (!a || !b) return;
    const alpha = edge.strong ? 1 : t;
    if (alpha <= 0) return;
    // The map's own lines only go where nothing is in the way: to the first
    // column of branches, never past it or through a pile above the title.
    if (!edge.strong) {
      const gap = Math.max(b.x - a.x - a.w, a.x - b.x - b.w);
      if (gap < 0 || gap > (edge.wide ? Infinity : 120)) return;
    }
    for (const pts of branchStrokes(a, b, edge.to))
      paintStroke(ctx, { pts, nib: edge.strong ? 2.6 : 2, ink: edge.ink, seed: 0.4 }, scale, INK_ALPHA * alpha * (edge.strong ? 1 : 0.75));
  }
  private paintAxis(ctx: CanvasRenderingContext2D, scale: number, t: number) {
    const tidy = this.doc.meta?.tidy;
    if (tidy?.kind !== 'timeline' || !tidy.axis || t <= 0) return;
    const [x1, y, x2] = tidy.axis;
    const pts: number[] = [];
    for (let i = 0; i <= 60; i++)
      pts.push(lerp(x1, x2, i / 60), y + Math.sin(i * 0.4) * 1.1, 92, 18);
    paintStroke(ctx, { pts, nib: 4, ink: 'black', seed: 0.7 }, scale, INK_ALPHA * t);
  }

  // ---- Painting --------------------------------------------------------------

  paint = () => {
    if (!this.frame) this.frame = requestAnimationFrame(this.run);
  };

  private place(ctx: CanvasRenderingContext2D, c: Camera, margin: number) {
    const k = c.z * this.dpr;
    ctx.setTransform(k, 0, 0, k, (margin - c.x * c.z) * this.dpr, (margin - c.y * c.z) * this.dpr);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }

  private paintItem(ctx: CanvasRenderingContext2D, p: Painted, scale: number) {
    const { item } = p;
    if (item.gone) return this.paintGhost(ctx, p, scale);
    if (item.kind === 'photo') return this.paintPhoto(ctx, item);
    if (item.kind === 'magnet') return this.paintMagnet(ctx, item);
    p.batches.forEach((batch, i) => this.paintBatch(ctx, p, batch, i, scale, INK_ALPHA));
    for (const t of p.typed) {
      ctx.fillStyle = colors.ink[t.ink];
      ctx.font = `${t.size}px ${config.fonts.interface}`;
      ctx.fillText(t.char, t.x, t.y);
    }
  }

  private paintBatch(ctx: CanvasRenderingContext2D, p: Painted, batch: Batch, i: number, scale: number, alpha: number) {
    const px = batch.nib * scale;
    const level = px < 1 ? 0 : px < 1.7 ? 1 : px < 2.6 ? 2 : px < 5 ? 3 : px < 11 ? 5 : 7;
    const key = `${i}/${level}`;
    let made = p.paths.get(key);
    if (!made) {
      const path = new Path2D();
      let width = batch.nib;
      for (const stroke of batch.strokes) {
        const s = streak(stroke, px);
        width = s.width;
        for (const line of s.lines) {
          path.moveTo(line[0]!, line[1]!);
          for (let k = 2; k < line.length; k += 2) path.lineTo(line[k]!, line[k + 1]!);
        }
      }
      made = { path, width };
      if (p.paths.size > 6) p.paths.clear();
      p.paths.set(key, made);
    }
    ctx.globalAlpha = alpha;
    ctx.lineWidth = Math.max(made.width, 0.9 / scale);
    ctx.strokeStyle = colors.ink[batch.ink];
    ctx.stroke(made.path);
    ctx.globalAlpha = 1;
  }

  private paintGhost(ctx: CanvasRenderingContext2D, p: Painted, scale: number) {
    const { gone } = p.item;
    const age = (Date.now() - gone!.at) / (config.timing.smudgeMinutes * 60_000);
    const strength = clamp(1 - age, 0, 1) ** 0.6;
    if (p.item.kind === 'photo' || p.item.kind === 'magnet') return;
    const dx = gone!.dx ?? 0;
    const dy = gone!.dy ?? 0;
    p.batches.forEach((batch, i) => {
      // The ink itself, almost gone, then thin streaks pulled along by the eraser.
      this.paintBatch(ctx, p, batch, i, scale, 0.13 * strength);
      ctx.save();
      for (let k = 1; k <= 7; k++) {
        ctx.translate(dx * 0.17, dy * 0.17);
        this.paintBatch(ctx, p, batch, i, scale, 0.052 * (1 - k / 9) * strength);
      }
      ctx.restore();
    });
    ctx.globalAlpha = 1;
  }

  private photo(src: string): HTMLImageElement | null {
    const known = this.photos.get(src);
    if (known) return typeof known === 'string' ? null : known;
    this.photos.set(src, 'loading');
    void this.photoAddress(src)
      .then((address) => {
        if (!address) throw new Error('No address');
        const image = new Image();
        image.decoding = 'async';
        image.src = address;
        return image.decode().then(() => image);
      })
      .then((image) => {
        this.photos.set(src, image);
        this.changed(
          [...this.painted.values()].filter((p) => p.item.src === src).map((p) => p.item.id)
        );
      })
      .catch(() => {
        this.photos.set(src, 'missing');
        this.changed(
          [...this.painted.values()].filter((p) => p.item.src === src).map((p) => p.item.id)
        );
      });
    return null;
  }
  /** Tries again to load photos that failed. */
  retryPhotos() {
    for (const [src, state] of this.photos) if (state === 'missing') this.photos.delete(src);
    this.sceneCamera.z = 0;
    this.paint();
  }

  private paintPhoto(ctx: CanvasRenderingContext2D, item: Item) {
    const c = center(item);
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate((item.rot * Math.PI) / 180);
    const w = item.w;
    const h = item.h;
    ctx.fillStyle = 'rgb(23 25 28 / 0.16)';
    ctx.fillRect(-w / 2 + 2, -h / 2 + 3, w, h);
    ctx.fillStyle = '#fff';
    ctx.fillRect(-w / 2, -h / 2, w, h);
    const edge = 6;
    const image = this.photo(item.src!);
    if (image) ctx.drawImage(image, -w / 2 + edge, -h / 2 + edge, w - edge * 2, h - edge * 2);
    else {
      ctx.fillStyle = '#DDE3E6';
      ctx.fillRect(-w / 2 + edge, -h / 2 + edge, w - edge * 2, h - edge * 2);
      if (this.photos.get(item.src!) === 'missing') {
        ctx.fillStyle = colors.text;
        ctx.font = `500 13px ${config.fonts.interface}`;
        ctx.textAlign = 'center';
        ctx.fillText('This photo didn’t load', 0, 0, w - 24);
        ctx.textAlign = 'start';
      }
    }
    ctx.restore();
    const pin = rotate({ x: c.x, y: item.y + 5 }, c, item.rot);
    disc(ctx, pin, 7, '#2A2E33');
  }

  private paintMagnet(ctx: CanvasRenderingContext2D, item: Item) {
    const c = center(item);
    disc(ctx, c, item.w / 2, colors.ink[item.ink]);
    ctx.fillStyle = '#fff';
    ctx.font = `700 15px ${config.fonts.interface}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(item.stop ?? ''), c.x, c.y + 1);
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
  }

  /** Paints a part of the board into any canvas. */
  paintInto(ctx: CanvasRenderingContext2D, r: Rect, scale: number, only?: (item: Item) => boolean) {
    const t = this.doc.meta?.tidy?.t ?? 0;
    if (!only || !this.glide) {
      for (const edge of this.edges) {
        if (this.lifted.size && (this.lifted.has(edge.from) || this.lifted.has(edge.to))) continue;
        if (overlaps(this.edgeBounds(edge), r)) this.paintEdge(ctx, edge, scale, t);
      }
      if (!this.glide) this.paintAxis(ctx, scale, t);
    }
    for (const p of this.sorted())
      if (overlaps(p.bounds, r) && !this.lifted.has(p.item.id) && (!only || only(p.item)))
        this.paintItem(ctx, p, scale);
  }

  private sceneRect(c = this.sceneCamera): Rect {
    return {
      x: c.x - MARGIN / c.z,
      y: c.y - MARGIN / c.z,
      w: (this.width + MARGIN * 2) / c.z,
      h: (this.height + MARGIN * 2) / c.z
    };
  }

  /** Paints 1 part of the scene again. */
  private repaint(area: Rect) {
    const c = this.sceneCamera;
    if (!c.z) return;
    const all = this.sceneRect();
    if (!overlaps(area, all)) return;
    const ctx = this.scene.getContext('2d')!;
    const k = c.z * this.dpr;
    const x = Math.floor((area.x - all.x) * k) - 1;
    const y = Math.floor((area.y - all.y) * k) - 1;
    const w = Math.ceil(area.w * k) + 3;
    const h = Math.ceil(area.h * k) + 3;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.clearRect(x, y, w, h);
    this.place(ctx, c, MARGIN);
    this.paintInto(ctx, { x: all.x + x / k, y: all.y + y / k, w: w / k, h: h / k }, k);
    ctx.restore();
  }

  private paintScene() {
    this.sceneCamera = { ...this.camera };
    const ctx = this.scene.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.scene.width, this.scene.height);
    this.place(ctx, this.sceneCamera, MARGIN);
    this.paintInto(ctx, this.sceneRect(), this.sceneCamera.z * this.dpr);
  }

  /** Slides the scene to the new view and paints the edges that came in. */
  private slideScene() {
    const old = this.sceneCamera;
    const dx = Math.round((old.x - this.camera.x) * old.z * this.dpr);
    const dy = Math.round((old.y - this.camera.y) * old.z * this.dpr);
    const ctx = this.spare.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.spare.width, this.spare.height);
    ctx.drawImage(this.scene, dx, dy);
    [this.scene, this.spare] = [this.spare, this.scene];
    this.sceneCamera = {
      z: old.z,
      x: old.x - dx / this.dpr / old.z,
      y: old.y - dy / this.dpr / old.z
    };
    const r = this.sceneRect();
    const k = old.z * this.dpr;
    if (dx) this.repaint({ x: dx > 0 ? r.x : r.x + r.w + dx / k, y: r.y, w: Math.abs(dx) / k, h: r.h });
    if (dy) this.repaint({ x: r.x, y: dy > 0 ? r.y : r.y + r.h + dy / k, w: r.w, h: Math.abs(dy) / k });
  }

  private run = () => {
    this.frame = 0;
    // Nothing to paint on while the page is being put away or has no size.
    if (!this.scene.width || !this.scene.height || !this.canvas.isConnected) return;
    const started = this.timings ? performance.now() : 0;
    const { ctx, camera, dpr } = this;
    if (!this.sceneCamera.z) this.paintScene();
    else if (this.sceneCamera.z === camera.z) {
      const dx = Math.abs(camera.x - this.sceneCamera.x) * camera.z;
      const dy = Math.abs(camera.y - this.sceneCamera.y) * camera.z;
      if (dx > this.width + MARGIN || dy > this.height + MARGIN) this.paintScene();
      else if (dx > MARGIN - 4 || dy > MARGIN - 4) this.slideScene();
    } else {
      const ratio = camera.z / this.sceneCamera.z;
      const r = this.sceneRect();
      const v = this.visible();
      const covered =
        v.x >= r.x && v.y >= r.y && v.x + v.w <= r.x + r.w && v.y + v.h <= r.y + r.h;
      if (ratio > 2.2 || ratio < 0.45 || (!covered && !this.glide)) this.paintScene();
      else {
        // Show the picture we have, then paint a sharp one when zooming rests.
        clearTimeout(this.resharpen);
        this.resharpen = window.setTimeout(() => {
          this.sceneCamera.z = 0;
          this.paint();
        }, 90);
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const s = this.sceneCamera;
    const ratio = camera.z / s.z;
    if (!this.glide)
      ctx.drawImage(
        this.scene,
        (-MARGIN * ratio + (s.x - camera.x) * camera.z) * dpr,
        (-MARGIN * ratio + (s.y - camera.y) * camera.z) * dpr,
        this.scene.width * ratio,
        this.scene.height * ratio
      );
    if (this.lift) this.paintLift(ctx);
    if (this.glide) this.paintGlide(ctx);
    this.place(ctx, camera, 0);
    const again = this.overlay(ctx, this);
    if (this.timings) this.timings.push(performance.now() - started);
    if (again) this.paint();
  };

  // ---- Dragging --------------------------------------------------------------

  /** Takes things off the scene so they can move freely. */
  liftUp(ids: Set<string>) {
    const members = [...ids].map((id) => this.painted.get(id)).filter((p) => p !== undefined);
    const inside = members.filter((p) => p.item.kind !== 'arrow' || !(p.item.from?.id || p.item.to?.id));
    const arrows = new Set<string>();
    for (const id of ids) for (const a of this.arrowsOn.get(id) ?? []) arrows.add(a);
    for (const p of members) if (!inside.includes(p)) arrows.add(p.item.id);
    const view = grow(this.visible(), 200 / this.camera.z);
    const all = union(inside.map((p) => p.bounds).filter((r) => overlaps(r, view)));
    this.lifted = new Set([...ids, ...arrows]);
    const dirty = [...this.lifted].map((id) => this.painted.get(id)?.bounds).filter((r) => r !== undefined);
    for (const edge of this.edges) if (this.lifted.has(edge.from) || this.lifted.has(edge.to)) dirty.push(this.edgeBounds(edge));
    const at = all ? intersect(all, grow(view, 600 / this.camera.z)) : { x: 0, y: 0, w: 1, h: 1 };
    const z = this.camera.z;
    const picture = document.createElement('canvas');
    picture.width = Math.max(1, Math.ceil(at.w * z * this.dpr) + 2);
    picture.height = Math.max(1, Math.ceil(at.h * z * this.dpr) + 2);
    const ctx = picture.getContext('2d')!;
    const k = z * this.dpr;
    ctx.setTransform(k, 0, 0, k, -at.x * k, -at.y * k);
    ctx.lineCap = ctx.lineJoin = 'round';
    const wanted = new Set(inside.map((p) => p.item.id));
    for (const p of this.sorted()) if (wanted.has(p.item.id)) this.paintItem(ctx, p, k);
    this.lift = {
      picture,
      at,
      z,
      ids: new Set(ids),
      arrows: [...arrows].map((id) => this.doc.get(id)!)
    };
    this.liftBy = { x: 0, y: 0 };
    if (dirty.length > 30) this.sceneCamera.z = 0;
    else dirty.forEach((r) => this.repaint(r));
    this.paint();
  }
  putDown() {
    this.lift = null;
    const dirty = [...this.lifted].map((id) => this.painted.get(id)?.bounds).filter((r) => r !== undefined);
    const edges = this.edges.filter((e) => this.lifted.has(e.from) || this.lifted.has(e.to));
    this.lifted = new Set();
    edges.forEach((e) => dirty.push(this.edgeBounds(e)));
    if (dirty.length > 30) this.sceneCamera.z = 0;
    else dirty.forEach((r) => this.repaint(r));
    this.paint();
  }
  /** Hides things that the overlay paints itself. */
  hide(ids: Iterable<string>) {
    const next = new Set(ids);
    const dirty = [...next, ...this.lifted].map((id) => this.painted.get(id)?.bounds).filter((r) => r !== undefined);
    this.lifted = next;
    dirty.forEach((r) => this.repaint(r));
    this.paint();
  }
  private paintLift(ctx: CanvasRenderingContext2D) {
    const lift = this.lift!;
    const { camera, dpr, liftBy } = this;
    const ratio = camera.z / lift.z;
    ctx.drawImage(
      lift.picture,
      (lift.at.x + liftBy.x - camera.x) * camera.z * dpr,
      (lift.at.y + liftBy.y - camera.y) * camera.z * dpr,
      lift.picture.width * ratio,
      lift.picture.height * ratio
    );
    this.place(ctx, camera, 0);
    const k = camera.z * dpr;
    const get = (id: string) => {
      const item = this.doc.get(id);
      return item && lift.ids.has(id) ? { ...item, x: item.x + liftBy.x, y: item.y + liftBy.y } : item;
    };
    for (const arrow of lift.arrows) {
      const both = lift.ids.has(arrow.id);
      const moved = both
        ? {
            ...arrow,
            from: { ...arrow.from!, x: arrow.from!.x + liftBy.x, y: arrow.from!.y + liftBy.y },
            to: { ...arrow.to!, x: arrow.to!.x + liftBy.x, y: arrow.to!.y + liftBy.y }
          }
        : arrow;
      for (const stroke of draw(moved, get).strokes) paintStroke(ctx, stroke, k);
    }
    const t = this.doc.meta?.tidy?.t ?? 0;
    for (const edge of this.edges)
      if (lift.ids.has(edge.from) || lift.ids.has(edge.to)) this.paintEdge(ctx, edge, k, t);
  }

  // ---- Gliding between the mess and the tidy board ---------------------------

  /** Prepares sprites so that many things can glide at once. */
  startGlide(ids: Iterable<string>, places: Map<string, Place>, z = this.camera.z) {
    const sprites = new Map<string, Sprite>();
    const k = Math.min(z, 1.5) * this.dpr;
    const SIZE = 2048;
    let page: HTMLCanvasElement | null = null;
    let ctx: CanvasRenderingContext2D | null = null;
    let x = 0;
    let y = 0;
    let row = 0;
    for (const id of ids) {
      const p = this.painted.get(id);
      if (!p || p.item.kind === 'arrow' || p.item.kind === 'frame' || p.item.gone) continue;
      const w = Math.ceil((p.item.w + 24) * k);
      const h = Math.ceil((p.item.h + 24) * k);
      if (w > SIZE || h > SIZE) continue;
      if (x + w > SIZE) {
        x = 0;
        y += row;
        row = 0;
      }
      if (!page || !ctx || y + h > SIZE) {
        page = document.createElement('canvas');
        page.width = page.height = SIZE;
        ctx = page.getContext('2d')!;
        ctx.lineCap = ctx.lineJoin = 'round';
        x = y = row = 0;
      }
      const flat = p.item.rot ? this.prepare({ ...p.item, rot: 0 }, this.doc.get) : p;
      ctx.setTransform(k, 0, 0, k, x - (p.item.x - 12) * k, y - (p.item.y - 12) * k);
      this.paintItem(ctx, flat, k);
      sprites.set(id, { page, x, y, w, h, ox: w / k / 2, oy: h / k / 2 });
      x += w;
      row = Math.max(row, h);
    }
    this.glide = { places, sprites, t: this.doc.meta?.tidy?.t ?? 0, z };
    this.paint();
  }
  moveGlide(places: Map<string, Place>, t: number) {
    if (!this.glide) return;
    this.glide.places = places;
    this.glide.t = t;
    this.paint();
  }
  endGlide() {
    if (!this.glide) return;
    this.glide = null;
    this.sceneCamera.z = 0;
    this.paint();
  }
  get gliding() {
    return this.glide !== null;
  }
  private paintGlide(ctx: CanvasRenderingContext2D) {
    const { places, sprites, t } = this.glide!;
    const { camera, dpr } = this;
    const k = camera.z * dpr;
    const view = this.visible();
    const moved = (id: string) => {
      const item = this.doc.get(id);
      const place = places.get(id);
      return item && place ? { ...item, ...fieldsAt(item, place) } : item;
    };
    this.place(ctx, camera, 0);
    for (const edge of this.edges) this.paintEdge(ctx, edge, k, t);
    this.paintAxis(ctx, k, t);
    for (const p of this.sorted()) {
      const { item } = p;
      const place = places.get(item.id);
      const sprite = sprites.get(item.id);
      if (place && sprite) {
        const cx = place[0] + place[3] / 2;
        const cy = place[1] + place[4] / 2;
        const reach = sprite.ox + sprite.oy;
        if (cx + reach < view.x || cx - reach > view.x + view.w || cy + reach < view.y || cy - reach > view.y + view.h) continue;
        const a = (place[2] * Math.PI) / 180;
        const cos = Math.cos(a) * k;
        const sin = Math.sin(a) * k;
        ctx.setTransform(cos, sin, -sin, cos, (cx - camera.x) * k, (cy - camera.y) * k);
        ctx.drawImage(sprite.page, sprite.x, sprite.y, sprite.w, sprite.h, -sprite.ox, -sprite.oy, sprite.ox * 2, sprite.oy * 2);
        this.place(ctx, camera, 0);
      } else if (place || item.kind === 'arrow') {
        const next = moved(item.id)!;
        for (const stroke of draw(next, (id) => moved(id)).strokes) paintStroke(ctx, stroke, k);
      } else if (overlaps(p.bounds, view)) this.paintItem(ctx, p, k);
    }
  }

  /** Paints an item that isn't on the board, or not where it belongs yet. */
  paintLoose(item: Item, ctx: CanvasRenderingContext2D, scale: number) {
    this.paintItem(ctx, this.prepare(item, this.doc.get), scale);
  }
  boundsNow = (id: string): Rect | null => this.painted.get(id)?.bounds ?? null;

  // ---- Finding things --------------------------------------------------------

  /** The top thing under a point. */
  hit(p: Point, options: { reach?: number; ghosts?: boolean; skip?: Set<string> } = {}): Item | null {
    const reach = (options.reach ?? 7) / this.camera.z;
    const list = this.sorted();
    let frame: Item | null = null;
    for (let i = list.length - 1; i >= 0; i--) {
      const { item, bounds } = list[i]!;
      if (Boolean(item.gone) !== Boolean(options.ghosts) || options.skip?.has(item.id)) continue;
      if (!overlaps(grow(bounds, reach), { ...p, w: 0.01, h: 0.01 })) continue;
      if (this.touches(item, p, reach)) {
        if (item.kind !== 'frame') return item;
        frame ??= item;
      }
    }
    return frame;
  }
  touches(item: Item, p: Point, reach: number): boolean {
    if (item.kind === 'ink') {
      const pts = item.pts!;
      const q = rotate(p, center(item), -item.rot);
      const x = q.x - item.x;
      const y = q.y - item.y;
      const near = reach + nibFor(item) / 2;
      if (pts.length === 4) return Math.hypot(x - pts[0]!, y - pts[1]!) < near;
      for (let i = 4; i < pts.length; i += 4)
        if (distanceToSegment({ x, y }, { x: pts[i - 4]!, y: pts[i - 3]! }, { x: pts[i]!, y: pts[i + 1]! }) < near)
          return true;
      return false;
    }
    if (item.kind === 'arrow') {
      const path = arrowPath(item, this.doc.get);
      let before = path[0];
      for (let i = 1; i <= 14; i++) {
        const next = pointOn(path, i / 14);
        if (distanceToSegment(p, before, next) < reach + 3) return true;
        before = next;
      }
      return false;
    }
    const q = rotate(p, center(item), -item.rot);
    const inside = q.x > item.x - 2 && q.x < item.x + item.w + 2 && q.y > item.y - 2 && q.y < item.y + item.h + 2;
    if (item.kind === 'frame' || (item.kind === 'note' && !item.text && item.shape !== 'none')) {
      const r = reach + 4;
      const deep = q.x > item.x + r && q.x < item.x + item.w - r && q.y > item.y + r && q.y < item.y + item.h - r;
      const label = item.kind === 'frame' && q.y < item.y && q.y > item.y - 34 && q.x > item.x && q.x < item.x + Math.min(item.w, 260);
      return label || (inside && !deep) || (!inside && !deep && q.x > item.x - r && q.x < item.x + item.w + r && q.y > item.y - r && q.y < item.y + item.h + r);
    }
    return inside;
  }
  /** Everything whose box is inside or, with `touch`, touches a rectangle. */
  within(r: Rect, touch = false): Item[] {
    return this.sorted()
      .filter(({ item, bounds }) => {
        if (item.gone) return false;
        if (touch) return overlaps(bounds, r);
        const c = item.kind === 'arrow' ? pointOn(arrowPath(item, this.doc.get), 0.5) : center(boundsOf(item));
        const inside = c.x > r.x && c.x < r.x + r.w && c.y > r.y && c.y < r.y + r.h;
        return item.kind === 'frame'
          ? item.x > r.x && item.y > r.y && item.x + item.w < r.x + r.w && item.y + item.h < r.y + r.h
          : inside;
      })
      .map((p) => p.item);
  }
  ghosts(): Item[] {
    return this.sorted().filter((p) => p.item.gone).map((p) => p.item);
  }
  /** Repaints smudges as they fade, and drops the ones that are gone. */
  fadeGhosts() {
    const ghosts = this.ghosts();
    if (ghosts.length) this.changed(ghosts.map((g) => g.id));
  }
}

/** A flat, glossy magnet: 1 disc, 1 hard highlight, 1 hard shadow. */
export function disc(ctx: CanvasRenderingContext2D, c: Point, r: number, color: string) {
  ctx.fillStyle = 'rgb(23 25 28 / 0.2)';
  ctx.beginPath();
  ctx.arc(c.x + r * 0.09, c.y + r * 0.16, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgb(255 255 255 / 0.5)';
  ctx.lineWidth = r * 0.12;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(c.x, c.y, r * 0.76, Math.PI * 1.1, Math.PI * 1.45);
  ctx.stroke();
}

function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(1, Math.min(a.x + a.w, b.x + b.w) - x),
    h: Math.max(1, Math.min(a.y + a.h, b.y + b.h) - y)
  };
}
