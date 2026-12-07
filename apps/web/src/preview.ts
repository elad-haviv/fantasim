/**
 * A rough picture of the planet from the worker's cells, drawn on the 2D canvas while the graphics driver is still
 * building the map shader (on Windows that first build can take many seconds). It is coarse on purpose: one sample
 * for every few pixels, coloured by biome and shaded a little by height.
 */
import { unprojectXYZ, type Frame } from '@fantasim/render';
import { BIOMES, type Terrain } from '@fantasim/terrain';

const STEP = 3;
let scratch: HTMLCanvasElement | null = null;

export function drawPreview(ctx: CanvasRenderingContext2D, F: Frame, T: Terrain, w: number, h: number, satellite: boolean) {
  const pw = Math.max(1, Math.ceil(w / STEP)), ph = Math.max(1, Math.ceil(h / STEP));
  scratch ??= document.createElement('canvas');
  if (scratch.width !== pw || scratch.height !== ph) {
    scratch.width = pw;
    scratch.height = ph;
  }
  const sc = scratch.getContext('2d')!;
  const img = sc.createImageData(pw, ph);
  const out = img.data, R = T.raster, rw = R.w, rh = R.h, src = R.data;
  // On the parchment the biome colours are washed towards the paper, as the finished map does.
  const wash = satellite ? 0 : 0.42, paper = [236, 222, 190];
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const p = unprojectXYZ(F, (x + 0.5) * STEP, (y + 0.5) * STEP);
      if (!p) continue;
      const lon = Math.atan2(p[1], p[0]), lat = Math.asin(Math.max(-1, Math.min(1, p[2])));
      const tx = Math.min(rw - 1, Math.max(0, Math.floor((lon / (2 * Math.PI) + 0.5) * rw)));
      const ty = Math.min(rh - 1, Math.max(0, Math.floor((0.5 - lat / Math.PI) * rh)));
      const o = (ty * rw + tx) * 4;
      const c = BIOMES[src[o]]?.color ?? [128, 128, 128];
      const e = src[o + 1] / 127.5 - 1;
      const shade = e > 0 ? 1 - e * 0.25 : 1 + e * 0.2;
      const q = (y * pw + x) * 4;
      out[q] = (c[0] * (1 - wash) + paper[0] * wash) * shade;
      out[q + 1] = (c[1] * (1 - wash) + paper[1] * wash) * shade;
      out[q + 2] = (c[2] * (1 - wash) + paper[2] * wash) * shade;
      out[q + 3] = 255;
    }
  }
  sc.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(scratch, 0, 0, pw, ph, 0, 0, pw * STEP, ph * STEP);
}
