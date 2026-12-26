/** Photos: resized here, without the location and camera data in the file. */
import { config } from '../config';
import { newId } from './doc';
import type { Jpeg } from './export';
import { readPhoto, writePhoto } from './shelf';

const { photoMegabytes, photoPixels } = config.limits;

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob>((done, fail) =>
    canvas.toBlob(
      (blob) => (blob ? done(blob) : fail(new Error('This photo couldn’t be read.'))),
      type,
      quality
    )
  );

function redraw(image: CanvasImageSource, w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Paints the photo onto a clean picture, which leaves all hidden data behind. */
export async function cleanPhoto(file: Blob): Promise<{ blob: Blob; w: number; h: number }> {
  if (file.size > photoMegabytes * 1024 * 1024)
    throw new Error(`Photos can be up to ${photoMegabytes} MB. This one is ${(file.size / 1024 / 1024).toFixed(1)} MB.`);
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('This photo couldn’t be read. Try a JPEG, PNG, or WebP file.');
  }
  const k = Math.min(1, photoPixels / Math.max(image.width, image.height));
  const canvas = redraw(image, image.width * k, image.height * k);
  image.close();
  let blob = await toBlob(canvas, 'image/webp', 0.84);
  // Some browsers can't write WebP and answer with PNG.
  if (blob.type !== 'image/webp') blob = await toBlob(canvas, 'image/jpeg', 0.86);
  return { blob, w: canvas.width, h: canvas.height };
}

export async function keepLocally(blob: Blob): Promise<string> {
  const src = `local:${newId()}`;
  await writePhoto(src, blob);
  return src;
}

/** Gets a photo's bytes, wherever they are. */
export async function photoBlob(src: string, headers: () => Record<string, string>): Promise<Blob | null> {
  if (src.startsWith('/')) {
    const response = await fetch(src);
    return response.ok ? response.blob() : null;
  }
  const kept = await readPhoto(src).catch(() => undefined);
  if (kept || src.startsWith('local:')) return kept ?? null;
  const response = await fetch(`/api/photos/${encodeURIComponent(src.slice(6))}`, { headers: headers() });
  if (!response.ok) return null;
  const blob = await response.blob();
  void writePhoto(src, blob).catch(() => {});
  return blob;
}

export const toDataAddress = (blob: Blob) =>
  new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });

export async function toJpeg(blob: Blob): Promise<Jpeg> {
  const image = await createImageBitmap(blob);
  const canvas = redraw(image, image.width, image.height);
  image.close();
  const jpeg = await toBlob(canvas, 'image/jpeg', 0.86);
  return { bytes: new Uint8Array(await jpeg.arrayBuffer()), w: canvas.width, h: canvas.height };
}
