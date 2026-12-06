/// The real planet is computed here, off the main thread, so the map stays smooth while it builds.
import type { Body } from '@fantasim/core';
import { buildTerrain } from '@fantasim/terrain';

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<{ id: number; body: Body }>) => void) | null;
  postMessage(msg: unknown, transfer: Transferable[]): void;
};

ctx.onmessage = (e) => {
  const { id, body } = e.data;
  try {
    const terrain = buildTerrain(body);
    // The mesh is cached in the worker and reused, so it is copied rather than moved.
    ctx.postMessage({ id, terrain }, [
      terrain.elev.buffer, terrain.temp.buffer, terrain.moist.buffer, terrain.biome.buffer, terrain.flux.buffer,
      terrain.down.buffer, terrain.rivers.start.buffer, terrain.rivers.xyz.buffer, terrain.rivers.flux.buffer,
      terrain.raster.data.buffer, terrain.raster.ids.buffer,
    ]);
  } catch (err) {
    ctx.postMessage({ id, error: err instanceof Error ? err.message : String(err) }, []);
  }
};
