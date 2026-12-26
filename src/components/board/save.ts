import type { App } from '~/board/app';
import { pieces, toPdf, toSvg, type Jpeg } from '~/board/export';
import { writeFile } from '~/board/file';
import { outlineText } from '~/board/outline';
import { photoBlob, toDataAddress, toJpeg } from '~/board/photos';
import { structure } from '~/board/structure';
import { config } from '~/config';

export type Format = 'png' | 'svg' | 'pdf' | 'outline' | 'file';

function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

const fileName = (title: string) =>
  title
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .toLowerCase()
    .slice(0, 60) || 'board';

/** Saves the board, or what is selected, as a file. */
export async function saveAs(
  app: App,
  format: Format,
  headers: () => Record<string, string>
): Promise<string> {
  const { doc } = app;
  const chosen = app.state.selection.size > 1 && format !== 'file';
  const items = chosen
    ? [...app.copied(), ...(doc.meta ? [doc.meta] : [])]
    : format === 'file'
      ? doc.all().filter((i) => !i.gone)
      : [...doc.live(), ...(doc.meta ? [doc.meta] : [])];
  const name = fileName(doc.title);
  if (format === 'outline') {
    const text = outlineText(structure(items.filter((i) => i.kind !== 'meta')));
    download(new Blob([`${doc.title}\n\n${text}\n`], { type: 'text/plain' }), `${name}.txt`);
    return `Saved ${name}.txt`;
  }
  const sources = [...new Set(items.flatMap((i) => (i.src ? [i.src] : [])))];
  const blobs = new Map<string, Blob>();
  for (const src of sources) {
    const blob = await photoBlob(src, headers).catch(() => null);
    if (blob) blobs.set(src, blob);
  }
  const lost = sources.length - blobs.size;
  const note = lost ? ` ${lost} ${lost === 1 ? 'photo' : 'photos'} couldn’t be included.` : '';
  if (format === 'pdf') {
    const photos: Record<string, Jpeg> = {};
    for (const [src, blob] of blobs) photos[src] = await toJpeg(blob);
    download(new Blob([toPdf(doc.title, items, photos) as BlobPart], { type: 'application/pdf' }), `${name}.pdf`);
    return `Saved ${name}.pdf.${note}`;
  }
  const photos: Record<string, string> = {};
  for (const [src, blob] of blobs) photos[src] = await toDataAddress(blob);
  if (format === 'file') {
    download(
      new Blob([writeFile({ title: doc.title, items: items.filter((i) => i.kind !== 'meta'), photos })], { type: 'application/json' }),
      `${name}.sprawl.json`
    );
    return `Saved ${name}.sprawl.json.${note}`;
  }
  if (format === 'svg') {
    download(new Blob([toSvg(doc.title, items, photos)], { type: 'image/svg+xml' }), `${name}.svg`);
    return `Saved ${name}.svg.${note}`;
  }
  const { area } = pieces(items);
  // Browsers limit a canvas to about 16,000 pixels on a side.
  const scale = Math.min(2, 12000 / area.w, 12000 / area.h, Math.sqrt(9e7 / (area.w * area.h)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(area.w * scale);
  canvas.height = Math.round(area.h * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = config.colors.enamel;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale, -area.x * scale, -area.y * scale);
  ctx.lineCap = ctx.lineJoin = 'round';
  const wanted = new Set(items.map((i) => i.id));
  app.view.paintInto(ctx, area, scale, chosen ? (item) => wanted.has(item.id) : (item) => !item.gone);
  const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  if (!png) throw new Error('This board is too large for a PNG. Try SVG or PDF.');
  download(png, `${name}.png`);
  return `Saved ${name}.png.${note}`;
}
