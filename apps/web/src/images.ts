/**
 * Loading a picture for a layer. It is read in the browser, scaled down, and kept inside the
 * world file as a data URL, so a world with pictures is still one file.
 */
import { IMAGE_LIMITS, greyToUrl, type LayerImage } from '@fantasim/core';

/** Files bigger than this are turned away before the browser tries to open them. */
const MAX_FILE_BYTES = 60 * 1024 * 1024;

export function imageLimitText(kind: LayerImage['kind']): string {
  const l = IMAGE_LIMITS[kind];
  return `${l.w} × ${l.h}`;
}

/** Read a PNG or JPEG the user picked and turn it into a layer picture, no larger than the limit for its kind. */
export async function loadLayerImage(file: File, kind: LayerImage['kind']): Promise<LayerImage> {
  if (file.size > MAX_FILE_BYTES) throw new Error('That picture is too big to load (over 60 MB).');
  let probe: ImageBitmap;
  try {
    probe = await createImageBitmap(file);
  } catch {
    throw new Error('That file could not be read as a picture. Use a PNG or a JPEG.');
  }
  const lim = IMAGE_LIMITS[kind];
  const k = Math.min(1, lim.w / probe.width, lim.h / probe.height);
  const w = Math.max(1, Math.round(probe.width * k)), h = Math.max(1, Math.round(probe.height * k));
  let bmp = probe;
  if (k < 1) {
    // Let the browser scale it down well; a plain draw at a small size would leave it speckled.
    bmp = await createImageBitmap(file, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }).catch(() => probe);
    if (bmp !== probe) probe.close();
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('This browser could not prepare the picture.');
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const px = ctx.getImageData(0, 0, w, h).data;
  if (kind === 'height') {
    // Brightness only. A see-through pixel counts as black.
    const grey = new Uint8Array(w * h);
    for (let i = 0; i < grey.length; i++) {
      const o = i * 4;
      grey[i] = Math.round(((px[o] * 0.299 + px[o + 1] * 0.587 + px[o + 2] * 0.114) * px[o + 3]) / 255);
    }
    return { kind, w, h, url: greyToUrl(grey) };
  }
  // A picture with see-through parts has to stay a PNG; anything else is far smaller as a JPEG.
  let clear = false;
  for (let o = 3; o < px.length; o += 4) {
    if (px[o] < 250) {
      clear = true;
      break;
    }
  }
  return { kind, w, h, url: clear ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.9) };
}

/** Roughly how much room a picture takes in the world file, in words. */
export function imageSizeText(image: LayerImage): string {
  const kb = image.url.length / 1024;
  return kb < 1000 ? `${Math.max(1, Math.round(kb))} KB` : `${(kb / 1024).toFixed(1)} MB`;
}
