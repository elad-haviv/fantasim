/** Loading a picture for an entry: scaled down so its longest side is at most `LORE_LIMITS.imageSide`, kept in the world file. */
import { LORE_LIMITS, type LoreImage } from '@fantasim/core';

const MAX_FILE_BYTES = 40 * 1024 * 1024;

export async function loadLoreImage(file: File): Promise<Omit<LoreImage, 'id'>> {
  if (file.size > MAX_FILE_BYTES) throw new Error('That picture is too big to load (over 40 MB).');
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new Error('That file could not be read as a picture. Use a PNG or a JPEG.');
  }
  const side = LORE_LIMITS.imageSide;
  const k = Math.min(1, side / bmp.width, side / bmp.height);
  const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser could not prepare the picture.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  // A picture with see-through parts (a coat of arms) stays a PNG; anything else is far smaller as a JPEG.
  const px = ctx.getImageData(0, 0, w, h).data;
  let clear = false;
  for (let o = 3; o < px.length; o += 4) if (px[o] < 250) {
    clear = true;
    break;
  }
  let url = clear ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.88);
  if (url.length > LORE_LIMITS.imageUrl) url = canvas.toDataURL('image/jpeg', 0.75);
  if (url.length > LORE_LIMITS.imageUrl) throw new Error('That picture is too detailed to keep in the world file.');
  return { name: file.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 120), w, h, url };
}
