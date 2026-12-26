/** Board to SVG, PNG, PDF, and outline text. Text becomes pen strokes. */
import { config } from '../config';
import { boundsOf, center, grow, lerp, rotate, union } from './geometry';
import { branchStrokes, draw, INK_ALPHA, streak, type InkStroke } from './ink';
import { outlineText } from './outline';
import { structure } from './structure';
import { titleOf } from './tidy';
import type { Item, Point, Rect } from './types';

const { colors } = config;
const EDGE = 48;

export const escapeXml = (text: string) =>
  text
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

/** Only a real image address made by this app may go in a file. */
const safeImage = (address: string | undefined) =>
  address && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(address)
    ? address
    : null;

type Piece =
  | { kind: 'ink'; item: Item; stroke: InkStroke; alpha: number }
  | { kind: 'letter'; char: string; x: number; y: number; size: number; color: string }
  | { kind: 'photo'; item: Item }
  | { kind: 'magnet'; item: Item };

/** Everything to paint, bottom first, and the area it covers. */
export function pieces(all: Item[]): { list: Piece[]; area: Rect } {
  const items = all
    .filter((i) => !i.gone && i.kind !== 'meta')
    .sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
  const byId = new Map(items.map((i) => [i.id, i]));
  const get = (id: string) => byId.get(id);
  const list: Piece[] = [];
  const tidy = all.find((i) => i.kind === 'meta')?.tidy;
  const arrows = new Set(
    items.filter((i) => i.kind === 'arrow').map((i) => `${i.from?.id}>${i.to?.id}`)
  );
  const line = (up: Item, item: Item, alpha: number, nib: number) => {
    if (arrows.has(`${up.id}>${item.id}`)) return;
    for (const pts of branchStrokes(boundsOf(up), boundsOf(item), item.id))
      list.push({ kind: 'ink', item, alpha, stroke: { pts, nib, ink: nib > 2 ? item.ink : 'black', seed: 0.4 } });
  };
  for (const item of items)
    if (item.link && item.parent && get(item.parent)) line(get(item.parent)!, item, 1, 2.6);
  if (tidy?.kind === 'map' && tidy.t > 0) {
    const s = structure(items);
    const title = titleOf(s);
    for (const unit of s.units.values()) {
      const up = unit.parent ?? (title && unit !== title ? title : null);
      if (up && !unit.item.link && unit.item.home && unit.via !== 'arrow' && up.item.kind !== 'frame')
        line(get(up.id)!, get(unit.id)!, tidy.t * 0.75, 2);
    }
  }
  if (tidy?.kind === 'timeline' && tidy.axis && tidy.t > 0) {
    const [x1, y, x2] = tidy.axis;
    const pts: number[] = [];
    for (let i = 0; i <= 60; i++) pts.push(lerp(x1, x2, i / 60), y + Math.sin(i * 0.4) * 1.1, 92, 18);
    if (items[0]) list.push({ kind: 'ink', item: items[0], alpha: tidy.t, stroke: { pts, nib: 4, ink: 'black', seed: 0.7 } });
  }
  for (const item of items) {
    if (item.kind === 'photo') list.push({ kind: 'photo', item });
    else if (item.kind === 'magnet') list.push({ kind: 'magnet', item });
    else {
      const made = draw(item, get);
      for (const stroke of made.strokes) list.push({ kind: 'ink', item, stroke, alpha: 1 });
      for (const t of made.typed) list.push({ kind: 'letter', char: t.char, x: t.x, y: t.y, size: t.size, color: colors.ink[t.ink] });
    }
  }
  const spots: Rect[] = items.map(boundsOf);
  for (const piece of list)
    if (piece.kind === 'ink')
      for (let i = 0; i < piece.stroke.pts.length; i += 4)
        spots.push({ x: piece.stroke.pts[i]!, y: piece.stroke.pts[i + 1]!, w: 0, h: 0 });
  return { list, area: grow(union(spots) ?? { x: 0, y: 0, w: 400, h: 300 }, EDGE) };
}

const f = (n: number) => String(Math.round(n * 10) / 10);
const pathOf = (lines: number[][], ox: number, oy: number) =>
  lines
    .map((line) => {
      let d = `M${f(line[0]! - ox)} ${f(line[1]! - oy)}L`;
      for (let i = 2; i < line.length; i += 2)
        d += `${i > 2 ? ' ' : ''}${f(line[i]! - ox)} ${f(line[i + 1]! - oy)}`;
      return d;
    })
    .join('');

export function toSvg(
  title: string,
  items: Item[],
  photos: Record<string, string> = {}
): string {
  const { list, area } = pieces(items);
  const parts: string[] = [];
  let group = '';
  for (const piece of list) {
    const item = 'item' in piece ? piece.item : null;
    if (group && (!item || group !== item.id)) {
      parts.push('</g>');
      group = '';
    }
    if (item && group !== item.id) {
      parts.push(`<g>${item.text ? `<title>${escapeXml(item.text)}</title>` : ''}`);
      group = item.id;
    }
    if (piece.kind === 'ink') {
      const s = streak(piece.stroke, piece.stroke.nib * 1.5);
      parts.push(
        `<path d="${pathOf(s.lines, area.x, area.y)}" stroke="${colors.ink[piece.stroke.ink]}" stroke-width="${Math.round(s.width * 100) / 100}" opacity="${Math.round(INK_ALPHA * piece.alpha * 100) / 100}"/>`
      );
    } else if (piece.kind === 'letter')
      parts.push(`<text x="${f(piece.x - area.x)}" y="${f(piece.y - area.y)}" font-family="sans-serif" font-size="${f(piece.size)}" fill="${piece.color}">${escapeXml(piece.char)}</text>`);
    else {
      const i = piece.item;
      const c = center(i);
      const x = f(i.x - area.x);
      const y = f(i.y - area.y);
      if (piece.kind === 'photo') {
        const image = safeImage(photos[i.src ?? '']);
        parts.push(
          `<g transform="rotate(${f(i.rot)} ${f(c.x - area.x)} ${f(c.y - area.y)})"><rect x="${x}" y="${y}" width="${f(i.w)}" height="${f(i.h)}" fill="#fff" stroke="${colors.line}"/>` +
            (image ? `<image x="${f(i.x - area.x + 6)}" y="${f(i.y - area.y + 6)}" width="${f(i.w - 12)}" height="${f(i.h - 12)}" preserveAspectRatio="none" href="${image}"/>` : '') +
            `<circle cx="${f(c.x - area.x)}" cy="${f(i.y - area.y + 5)}" r="7" fill="#2A2E33"/></g>`
        );
      } else
        parts.push(
          `<circle cx="${f(c.x - area.x)}" cy="${f(c.y - area.y)}" r="${f(i.w / 2)}" fill="${colors.ink[i.ink]}"/><text x="${f(c.x - area.x)}" y="${f(c.y - area.y + 5)}" font-family="sans-serif" font-size="15" font-weight="700" fill="#fff" text-anchor="middle">${Number(i.stop ?? 0) || ''}</text>`
        );
    }
  }
  if (group) parts.push('</g>');
  const w = f(area.w);
  const h = f(area.h);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img">` +
    `<title>${escapeXml(title)}</title><desc>${escapeXml(outlineText(structure(items.filter((i) => !i.gone && i.kind !== 'meta'))))}</desc>` +
    `<rect width="100%" height="100%" fill="${colors.enamel}"/>` +
    `<g fill="none" stroke-linecap="round" stroke-linejoin="round">${parts.join('')}</g></svg>`
  );
}

export type Jpeg = { bytes: Uint8Array; w: number; h: number };

const rgb = (hex: string) =>
  [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)).join(' ');
const latin = (text: string) =>
  Array.from(text, (c) => {
    const n = c.codePointAt(0)!;
    return n >= 32 && n < 256 && n !== 127 ? c : ({ '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-', '→': '>' }[c] ?? ' ');
  }).join('');
const pdfText = (text: string) =>
  `(${latin(text).replace(/[\\()]/g, (c) => `\\${c}`)})`;

/** A 1-page PDF drawn with lines, with hidden text so it can be searched. */
export function toPdf(title: string, items: Item[], photos: Record<string, Jpeg> = {}): Uint8Array {
  const { list, area } = pieces(items);
  // PDF pages stop at 14,400 points.
  const k = Math.min(0.75, 14000 / Math.max(area.w, area.h));
  const W = area.w * k;
  const H = area.h * k;
  const X = (x: number) => ((x - area.x) * k).toFixed(2);
  const Y = (y: number) => (H - (y - area.y) * k).toFixed(2);
  const out: string[] = [`${rgb(colors.enamel)} rg 0 0 ${W.toFixed(2)} ${H.toFixed(2)} re f 1 J 1 j`];
  const images = new Map<string, string>();
  const alphas = new Map<string, number>();
  const discAt = (p: Point, r: number, color: string) => {
    out.push(`${rgb(color)} RG ${(r * 2 * k).toFixed(2)} w ${X(p.x)} ${Y(p.y)} m ${X(p.x + 0.01)} ${Y(p.y)} l S`);
  };
  for (const piece of list) {
    if (piece.kind === 'ink') {
      const s = streak(piece.stroke, piece.stroke.nib * 1.5);
      const alpha = (INK_ALPHA * piece.alpha).toFixed(2);
      if (!alphas.has(alpha)) alphas.set(alpha, alphas.size + 1);
      out.push(`/G${alphas.get(alpha)} gs ${rgb(colors.ink[piece.stroke.ink])} RG ${(s.width * k).toFixed(2)} w`);
      for (const line of s.lines) {
        let d = `${X(line[0]!)} ${Y(line[1]!)} m`;
        for (let i = 2; i < line.length; i += 2) d += ` ${X(line[i]!)} ${Y(line[i + 1]!)} l`;
        out.push(d);
      }
      out.push('S');
    } else if (piece.kind === 'letter')
      out.push(`BT /F1 ${(piece.size * k).toFixed(1)} Tf ${rgb(piece.color)} rg ${X(piece.x)} ${Y(piece.y)} Td ${pdfText(piece.char)} Tj ET`);
    else if (piece.kind === 'magnet') {
      const c = center(piece.item);
      discAt(c, piece.item.w / 2, colors.ink[piece.item.ink]);
      out.push(`BT /F1 ${(15 * k).toFixed(1)} Tf 1 1 1 rg ${X(c.x - 4)} ${Y(c.y + 5)} Td ${pdfText(String(piece.item.stop ?? ''))} Tj ET`);
    } else {
      const i = piece.item;
      const c = center(i);
      const quad = (m: number) =>
        [[i.x + m, i.y + m], [i.x + i.w - m, i.y + m], [i.x + i.w - m, i.y + i.h - m], [i.x + m, i.y + i.h - m]].map(([x, y]) => rotate({ x: x!, y: y! }, c, i.rot));
      const q = quad(0);
      out.push(`1 1 1 rg ${rgb(colors.line)} RG 0.5 w ${q.map((p, n) => `${X(p.x)} ${Y(p.y)} ${n ? 'l' : 'm'}`).join(' ')} b`);
      const image = photos[i.src ?? ''];
      if (image) {
        if (!images.has(i.src!)) images.set(i.src!, `I${images.size + 1}`);
        const a = (-i.rot * Math.PI) / 180;
        const w = (i.w - 12) * k;
        const h = (i.h - 12) * k;
        const corner = quad(6)[3]!;
        out.push(`q ${(w * Math.cos(a)).toFixed(3)} ${(w * Math.sin(a)).toFixed(3)} ${(-h * Math.sin(a)).toFixed(3)} ${(h * Math.cos(a)).toFixed(3)} ${X(corner.x)} ${Y(corner.y)} cm /${images.get(i.src!)} Do Q`);
      }
      discAt(rotate({ x: c.x, y: i.y + 5 }, c, i.rot), 7, '#2A2E33');
    }
  }
  for (const item of items)
    if (item.text && !item.gone && item.kind !== 'meta')
      out.push(`BT 3 Tr /F1 ${(13 * k).toFixed(1)} Tf ${X(item.x)} ${Y(item.y + item.h / 2)} Td ${pdfText(item.text.replaceAll('\n', ' '))} Tj 0 Tr ET`);

  const objects: (string | [string, Uint8Array])[] = [];
  const add = (body: string | [string, Uint8Array]) => objects.push(body);
  const imageRefs = [...images.values()].map((name, i) => `/${name} ${6 + i} 0 R`).join(' ');
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  add(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(2)} ${H.toFixed(2)}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> /XObject << ${imageRefs} >> /ExtGState << ${[...alphas].map(([a, n]) => `/G${n} << /CA ${a} /ca ${a} >>`).join(' ')} >> >> >>`
  );
  const page = bytesOf(out.join('\n'));
  add([`<< /Length ${page.length} >>`, page]);
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  for (const src of images.keys()) {
    const { bytes, w, h } = photos[src]!;
    add([`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>`, bytes]);
  }
  add(`<< /Title ${pdfText(title)} /Producer ${pdfText(config.name)} >>`);
  const chunks: Uint8Array[] = [bytesOf('%PDF-1.4\n')];
  let at = chunks[0]!.length;
  const push = (b: Uint8Array) => {
    chunks.push(b);
    at += b.length;
  };
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(at);
    push(bytesOf(`${i + 1} 0 obj\n`));
    if (typeof body === 'string') push(bytesOf(body));
    else {
      push(bytesOf(`${body[0]}\nstream\n`));
      push(body[1]);
      push(bytesOf('\nendstream'));
    }
    push(bytesOf('\nendobj\n'));
  });
  const xref = at;
  push(
    bytesOf(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF`
    )
  );
  const all = new Uint8Array(at);
  let to = 0;
  for (const chunk of chunks) {
    all.set(chunk, to);
    to += chunk.length;
  }
  return all;
}

function bytesOf(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 255;
  return out;
}
