import { describe, expect, it } from 'vitest';
import { newWorld } from '@fantasim/core';
import type { View } from '@fantasim/render';
import { betweenKeys, cameraAt, ease, lonDelta, sameView, wrapLon } from '../src/record/camera';
import { recordingName } from '../src/record/names';
import { MAX_FRAMES, clockText, frameSchedule, sizeText } from '../src/record/schedule';
import { GIF_MIN_WIDTH, frameSize, gifDelays, gifFit, shrink } from '../src/record/sizes';

const years = (s: ReturnType<typeof frameSchedule>) => Array.from({ length: s.frames }, (_, i) => s.yearAt(i));

describe('frame schedule', () => {
  it('shows the first and the last year, both ends included', () => {
    const s = frameSchedule({ from: 0, to: 200, yearsPerSecond: 10, fps: 24, stillSeconds: 5 });
    // 200 years at 10 a second is 20 seconds: 480 frames to reach the last year, and the frame that shows it.
    expect(s.frames).toBe(481);
    expect(s.yearAt(0)).toBe(0);
    expect(s.yearAt(s.frames - 1)).toBe(200);
    expect(s.seconds).toBeCloseTo(481 / 24);
  });

  it('moves the year on at the asked rate and never backwards', () => {
    const s = frameSchedule({ from: 100, to: 130, yearsPerSecond: 10, fps: 30, stillSeconds: 5 });
    const ys = years(s);
    expect(ys.slice(0, 7)).toEqual([100, 100, 100, 101, 101, 101, 102]);
    for (let i = 1; i < ys.length; i++) expect(ys[i]).toBeGreaterThanOrEqual(ys[i - 1]);
    expect(s.yearAt(30)).toBe(110);
    expect(s.yearAt(60)).toBe(120);
    expect(ys[ys.length - 1]).toBe(130);
    // Every year of the span is shown when there are more frames than years.
    expect(new Set(ys).size).toBe(31);
  });

  it('skips years when they pass faster than frames, and still ends on the last', () => {
    const s = frameSchedule({ from: 0, to: 1000, yearsPerSecond: 100, fps: 24, stillSeconds: 5 });
    expect(s.frames).toBe(241);
    expect(s.yearAt(1)).toBe(4);
    expect(s.yearAt(6)).toBe(25);
    expect(s.yearAt(240)).toBe(1000);
  });

  it('ends on the last year when the rate does not divide the span', () => {
    const s = frameSchedule({ from: 0, to: 7, yearsPerSecond: 3, fps: 24, stillSeconds: 5 });
    expect(s.frames).toBe(57);
    expect(s.yearAt(55)).toBe(6);
    expect(s.yearAt(56)).toBe(7);
  });

  it('holds a still year for the asked seconds', () => {
    const s = frameSchedule({ from: 250, to: 250, yearsPerSecond: 10, fps: 30, stillSeconds: 8 });
    expect(s.frames).toBe(240);
    expect(new Set(years(s))).toEqual(new Set([250]));
    expect(s.seconds).toBe(8);
  });

  it('is safe with odd input', () => {
    expect(frameSchedule({ from: 50, to: 10, yearsPerSecond: 10, fps: 30, stillSeconds: 2 }).frames).toBe(60);
    expect(frameSchedule({ from: 0, to: 10, yearsPerSecond: 0, fps: 30, stillSeconds: 2 }).frames).toBe(31);
    expect(frameSchedule({ from: 0, to: 0, yearsPerSecond: 10, fps: 30, stillSeconds: 0 }).frames).toBe(1);
    expect(frameSchedule({ from: 0, to: 1e9, yearsPerSecond: 1, fps: 60, stillSeconds: 2 }).frames).toBe(MAX_FRAMES);
    expect(frameSchedule({ from: 0, to: 0.4, yearsPerSecond: NaN, fps: NaN, stillSeconds: NaN }).frames).toBe(1);
  });

  it('gives the camera 0 on the first frame and 1 on the last', () => {
    const s = frameSchedule({ from: 0, to: 100, yearsPerSecond: 25, fps: 24, stillSeconds: 5 });
    expect(s.progressAt(0)).toBe(0);
    expect(s.progressAt(s.frames - 1)).toBe(1);
    expect(s.progressAt(48)).toBeCloseTo(0.5);
    expect(frameSchedule({ from: 0, to: 0, yearsPerSecond: 1, fps: 30, stillSeconds: 0 }).progressAt(0)).toBe(0);
  });

  it('says lengths and sizes plainly', () => {
    expect(clockText(8)).toBe('8 s');
    expect(clockText(20.04)).toBe('20 s');
    expect(clockText(80)).toBe('1 min 20 s');
    expect(clockText(120)).toBe('2 min');
    expect(sizeText(840_000)).toBe('840 KB');
    expect(sizeText(12_440_000)).toBe('12.4 MB');
  });
});

describe('camera', () => {
  const base: View = { lon: 0.5, lat: 0.25, zoom: 2, proj: 'globe' };
  const deg = (d: number) => (d * Math.PI) / 180;

  it('goes the short way round in longitude', () => {
    expect(lonDelta(deg(170), deg(-170))).toBeCloseTo(deg(20));
    expect(lonDelta(deg(-170), deg(170))).toBeCloseTo(deg(-20));
    expect(lonDelta(deg(10), deg(100))).toBeCloseTo(deg(90));
    expect(lonDelta(0, Math.PI)).toBeCloseTo(Math.PI);
    const mid = betweenKeys({ lon: deg(170), lat: 0, zoom: 1 }, { lon: deg(-170), lat: 0, zoom: 1 }, 0.5);
    expect(Math.abs(mid.lon)).toBeCloseTo(Math.PI);
    const quarter = betweenKeys({ lon: deg(170), lat: 0, zoom: 1 }, { lon: deg(-170), lat: 0, zoom: 1 }, 0.25, 'linear');
    expect(quarter.lon).toBeCloseTo(deg(175));
  });

  it('keeps longitudes inside one turn', () => {
    expect(wrapLon(deg(190))).toBeCloseTo(deg(-170));
    expect(wrapLon(deg(-190))).toBeCloseTo(deg(170));
    expect(wrapLon(deg(720 + 30))).toBeCloseTo(deg(30));
  });

  it('eases: slow at the ends, exact at both, half way in the middle', () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeCloseTo(0.5);
    expect(ease(0.1)).toBeLessThan(0.1);
    expect(ease(0.9)).toBeGreaterThan(0.9);
    expect(ease(0.3, 'linear')).toBe(0.3);
    expect(ease(-1)).toBe(0);
    expect(ease(2)).toBe(1);
  });

  it('zooms by equal ratios, eased', () => {
    const a = { lon: 0, lat: 0, zoom: 1 }, b = { lon: 0, lat: 0.6, zoom: 16 };
    expect(betweenKeys(a, b, 0).zoom).toBe(1);
    expect(betweenKeys(a, b, 1).zoom).toBe(16);
    expect(betweenKeys(a, b, 0.5).zoom).toBeCloseTo(4);
    expect(betweenKeys(a, b, 0.25, 'linear').zoom).toBeCloseTo(2);
    // Eased: a quarter of the way through, less than a quarter of the zooming is done.
    expect(betweenKeys(a, b, 0.25).zoom).toBeLessThan(2);
    expect(betweenKeys(a, b, 0.5).lat).toBeCloseTo(0.3);
    expect(betweenKeys(a, { ...b, zoom: 1e6 }, 1).zoom).toBe(64);
  });

  it('holds still, spins, or follows the path, and never changes the map shape', () => {
    expect(cameraAt({ kind: 'still' }, base, 0.7)).toBe(base);
    const spin = cameraAt({ kind: 'spin', degrees: 90 }, base, 0.5);
    expect(spin.lon).toBeCloseTo(0.5 + deg(45));
    expect(spin.lat).toBe(base.lat);
    expect(spin.zoom).toBe(base.zoom);
    expect(cameraAt({ kind: 'spin', degrees: 360 }, base, 1).lon).toBeCloseTo(0.5);
    expect(cameraAt({ kind: 'spin', degrees: -90 }, base, 1).lon).toBeCloseTo(0.5 - deg(90));
    const plan = { kind: 'path' as const, start: { lon: 0, lat: 0, zoom: 1 }, end: { lon: 1, lat: 0.5, zoom: 4 }, easing: 'smooth' as const };
    const flat: View = { ...base, proj: 'mollweide' };
    expect(cameraAt(plan, flat, 0)).toEqual({ lon: 0, lat: 0, zoom: 1, proj: 'mollweide' });
    expect(cameraAt(plan, flat, 1)).toEqual({ lon: 1, lat: 0.5, zoom: 4, proj: 'mollweide' });
    expect(cameraAt(plan, flat, 0.5).zoom).toBeCloseTo(2);
    expect(sameView(cameraAt(plan, flat, 0.5), cameraAt(plan, flat, 0.5))).toBe(true);
    expect(sameView(cameraAt(plan, flat, 0.5), cameraAt(plan, flat, 0.51))).toBe(false);
  });
});

describe('frame sizes', () => {
  it('has the presets, with text sized for a frame 720 tall', () => {
    expect(frameSize('720p', null)).toEqual({ width: 1280, height: 720, cssWidth: 1280, cssHeight: 720, scale: 1 });
    expect(frameSize('1080p', null)).toEqual({ width: 1920, height: 1080, cssWidth: 1280, cssHeight: 720, scale: 1.5 });
    expect(frameSize('square', null)).toEqual({ width: 1080, height: 1080, cssWidth: 720, cssHeight: 720, scale: 1.5 });
  });

  it('takes the screen as it is, with even sides', () => {
    const s = frameSize('screen', { width: 1011, height: 633, dpr: 2 });
    expect(s).toMatchObject({ width: 2022, height: 1266, scale: 2 });
    const odd = frameSize('screen', { width: 1011.5, height: 632.5, dpr: 1 });
    expect(odd.width % 2).toBe(0);
    expect(odd.height % 2).toBe(0);
    expect(odd.cssWidth * odd.scale).toBeCloseTo(odd.width);
    // A very large screen is brought inside the largest frame.
    const big = frameSize('screen', { width: 5000, height: 2000, dpr: 2 });
    expect(big.width).toBe(3840);
    expect(big.height).toBe(1536);
    // No map on screen: 720p.
    expect(frameSize('screen', null).width).toBe(1280);
    expect(frameSize('screen', { width: 0, height: 0, dpr: 1 }).height).toBe(720);
  });

  it('shrinks a frame without changing what is in it', () => {
    const s = shrink(frameSize('1080p', null), 0.5);
    expect(s.width).toBe(960);
    expect(s.height).toBe(540);
    expect(s.cssWidth).toBe(1280);
    expect(s.cssHeight).toBeCloseTo(720);
    expect(s.scale).toBeCloseTo(0.75);
  });

  it('caps a GIF by frames times pixels', () => {
    const size = frameSize('720p', null);
    expect(gifFit(size, 100)).toEqual({ size, reduced: false, ok: true });
    const long = gifFit(size, 1000);
    expect(long.reduced).toBe(true);
    expect(long.ok).toBe(true);
    expect(long.size.width).toBeLessThan(1280);
    expect(long.size.width * long.size.height * 1000).toBeLessThanOrEqual(225_000_000 * 1.02);
    expect(long.size.width / long.size.height).toBeCloseTo(16 / 9, 1);
    const never = gifFit(size, 20000);
    expect(never.ok).toBe(false);
    expect(never.size.width).toBe(GIF_MIN_WIDTH);
  });

  it('spreads GIF delays so the clip keeps its length', () => {
    expect(gifDelays(6, 24)).toEqual([4, 4, 5, 4, 4, 4]);
    expect(gifDelays(24, 24).reduce((a, b) => a + b)).toBe(100);
    expect(gifDelays(30, 30).reduce((a, b) => a + b)).toBe(100);
    expect(Math.min(...gifDelays(30, 30))).toBeGreaterThanOrEqual(2);
  });
});

describe('file names', () => {
  const world = { ...newWorld(), name: 'The Nine Lamps' };
  it('names the world, the planet and the years', () => {
    expect(recordingName(world, 'Tessaly', { from: 0, to: 200 }, 'webm')).toBe('the-nine-lamps-tessaly-years-0-200.webm');
    expect(recordingName(world, 'Tessaly', { from: 120, to: 120 }, 'gif')).toBe('the-nine-lamps-tessaly-year-120.gif');
    expect(recordingName(world, 'Tessaly', null, 'mp4')).toBe('the-nine-lamps-tessaly.mp4');
    expect(recordingName(world, 'Tessaly', { from: -50, to: 25 }, 'webm')).toBe('the-nine-lamps-tessaly-years-minus-50-25.webm');
  });
  it('is safe for any name', () => {
    expect(recordingName({ ...world, name: '???' }, '  ', { from: 0, to: 9 }, 'gif')).toBe('world-years-0-9.gif');
    expect(recordingName({ ...world, name: 'a/b\\c:d' }, 'Ünder Wörld!', null, 'webm')).toBe('a-b-c-d-ünder-wörld.webm');
    expect(recordingName(world, 'The Nine Lamps', null, 'webm')).toBe('the-nine-lamps.webm');
    expect(recordingName({ ...world, name: 'The World of Veseth' }, 'Veseth', { from: 0, to: 200 }, 'webm')).toBe('the-world-of-veseth-years-0-200.webm');
    expect(recordingName({ ...world, name: 'Vesethia' }, 'Veseth', null, 'gif')).toBe('vesethia-veseth.gif');
    const long = recordingName({ ...world, name: 'x'.repeat(300) }, 'y'.repeat(300), { from: 0, to: 1000 }, 'webm');
    expect(long.length).toBeLessThanOrEqual(80 + 5);
    expect(long.endsWith('-years-0-1000.webm')).toBe(true);
  });
});

describe('GIF frames', () => {
  const px = (...c: number[][]) => new Uint8ClampedArray(c.flatMap((v) => [...v, 255]));
  it('finds the nearest colour and remembers it', async () => {
    const { PaletteMap } = await import('../src/record/gifFrames');
    const map = new PaletteMap([[0, 0, 0], [255, 255, 255], [200, 30, 30]]);
    expect(map.nearest(10, 10, 10)).toBe(0);
    expect(map.nearest(250, 240, 250)).toBe(1);
    expect(map.nearest(190, 40, 40)).toBe(2);
    expect(map.nearest(190, 40, 40)).toBe(2);
  });

  it('keeps the pixels that did not change and indexes the rest', async () => {
    const { CLEAR, PaletteMap, indexFrame } = await import('../src/record/gifFrames');
    const map = new PaletteMap([[0, 0, 0], [255, 255, 255]]);
    const a = px([0, 0, 0], [255, 255, 255], [0, 0, 0], [255, 255, 255]);
    const b = px([0, 0, 0], [0, 0, 0], [255, 255, 255], [255, 255, 255]);
    const out = new Uint8Array(4);
    expect(indexFrame(a, 2, 2, map, false, null, out)).toBe(0);
    expect([...out]).toEqual([0, 1, 0, 1]);
    expect(indexFrame(b, 2, 2, map, false, a, out)).toBe(2);
    expect([...out]).toEqual([CLEAR, 0, 1, CLEAR]);
  });

  it('dithers a mid grey into a pattern of both colours, the same every time', async () => {
    const { BAYER, PaletteMap, indexFrame } = await import('../src/record/gifFrames');
    // Every threshold once, evenly spread about zero.
    expect(new Set(BAYER).size).toBe(64);
    expect([...BAYER].reduce((s, v) => s + v, 0)).toBeCloseTo(0);
    const map = new PaletteMap([[120, 120, 120], [136, 136, 136]]);
    const grey = new Uint8ClampedArray(64 * 4).fill(128);
    const flat = new Uint8Array(64), dotted = new Uint8Array(64), again = new Uint8Array(64);
    indexFrame(grey, 8, 8, map, false, null, flat);
    indexFrame(grey, 8, 8, map, true, null, dotted);
    indexFrame(grey, 8, 8, map, true, null, again);
    expect(new Set(flat).size).toBe(1);
    expect(new Set(dotted).size).toBe(2);
    expect([...again]).toEqual([...dotted]);
  });

  it('samples pixels across a frame and fills a palette to 256 slots', async () => {
    const { fullPalette, samplePixels } = await import('../src/record/gifFrames');
    const big = new Uint8ClampedArray(1000 * 4).fill(7);
    const s = samplePixels(big, 100);
    expect(s.length / 4).toBeGreaterThanOrEqual(90);
    expect(s.length / 4).toBeLessThanOrEqual(120);
    expect(s[3]).toBe(255);
    expect(fullPalette([[1, 2, 3]]).length).toBe(256);
  });
});

describe('a GIF file', () => {
  const W = 48, H = 32;
  /** A busy picture that changes a little with each frame: a gradient, a moving band and some speckle from a fixed rule. */
  const frame = (t: number) => {
    const px = new Uint8ClampedArray(W * H * 4);
    for (let y = 0, p = 0; y < H; y++)
      for (let x = 0; x < W; x++, p += 4) {
        const band = (x + t * 3) % W < 6 ? 90 : 0;
        px[p] = (x * 5 + band) & 255;
        px[p + 1] = (y * 7 + ((x * 31 + y * 17) % 13)) & 255;
        px[p + 2] = ((x ^ y) * 3 + band) & 255;
        px[p + 3] = 255;
      }
    return px;
  };
  const make = async (shared: boolean, dither: boolean, frames = 6) => {
    const { GifWriter } = await import('../src/record/gifWriter');
    const { samplePixels } = await import('../src/record/gifFrames');
    const samples = shared ? samplePixels(frame(0), 400) : null;
    const w = new GifWriter(W, H, dither, samples);
    let last = 0;
    for (let t = 0; t < frames; t++) {
      const bytes = w.frame(frame(t), 4);
      expect(bytes).toBeGreaterThan(last);
      last = bytes;
    }
    return w.finish();
  };
  const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
  it('is the same, byte for byte, each time it is made from the same frames', async () => {
    for (const shared of [true, false])
      for (const dither of [true, false]) {
        const a = await make(shared, dither), b = await make(shared, dither);
        expect(a.length).toBeGreaterThan(200);
        expect(same(a, b)).toBe(true);
      }
    // Different settings do give different files, so the comparison above is not empty.
    expect(same(await make(true, true), await make(true, false))).toBe(false);
  });
  it('writes nothing new for a frame that did not change, so a still picture cannot jump', async () => {
    const { GifWriter } = await import('../src/record/gifWriter');
    const { samplePixels } = await import('../src/record/gifFrames');
    for (const samples of [samplePixels(frame(0), 400), null]) {
      const w = new GifWriter(W, H, true, samples);
      const first = w.frame(frame(0), 4);
      const second = w.frame(frame(0), 4);
      const third = w.frame(frame(0), 4);
      // A frame of "the same as before" packs to very little, plus its own palette when it carries one.
      expect(second - first).toBe(third - second);
      expect(second - first).toBeLessThan(samples ? 200 : 200 + 768);
    }
  });
  it('starts with the GIF header and ends with the trailer', async () => {
    const file = await make(true, true, 2);
    expect(String.fromCharCode(...file.slice(0, 6))).toBe('GIF89a');
    expect(file[file.length - 1]).toBe(0x3b);
  });
});
