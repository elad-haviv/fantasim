/// <reference lib="webworker" />
/**
 * Runs the world graph's force layout off the main thread and posts positions back about thirty
 * times a second until it settles. See `layoutClient.ts` for the messages.
 */
import { ForceLayout } from './layout';
import type { ToLayout } from './layoutClient';

const L = new ForceLayout();
let version = 0;
let timer: ReturnType<typeof setTimeout> | 0 = 0;

function post() {
  const x = Float32Array.from(L.x), y = Float32Array.from(L.y);
  (self as unknown as DedicatedWorkerGlobalScope).postMessage({ type: 'pos', version, x, y, alpha: L.alpha }, [x.buffer, y.buffer]);
}

function loop() {
  timer = 0;
  const t0 = performance.now();
  while (!L.settled && performance.now() - t0 < 30) L.tick();
  post();
  if (!L.settled) timer = setTimeout(loop, 0);
}
const wake = () => { if (!timer) timer = setTimeout(loop, 0); };

self.onmessage = (e: MessageEvent<ToLayout>) => {
  const m = e.data;
  if (m.type === 'graph') {
    version = m.version;
    const links = Array.from(m.a, (a, i) => ({ a, b: m.b[i] }));
    L.setGraph(m.ids, links, m.reheat);
    L.linkDistance = m.linkDistance;
    post();
    wake();
  } else if (m.type === 'drag') {
    if (m.version !== version || m.i >= L.ids.length) return;
    L.fixed[m.i] = 1;
    L.x[m.i] = m.x;
    L.y[m.i] = m.y;
    L.alpha = Math.max(L.alpha, 0.1);
    wake();
  } else if (m.type === 'release') {
    if (m.version === version && m.i < L.ids.length) L.fixed[m.i] = 0;
  }
};
