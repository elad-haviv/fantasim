/**
 * The main thread's side of the graph layout. It runs `ForceLayout` in a worker and keeps the
 * latest positions for drawing and hit testing. Where workers are not available (tests), it runs
 * the layout here instead, a few milliseconds per frame.
 */
import { ForceLayout, type LayoutLink } from './layout';

export type ToLayout =
  | { type: 'graph'; version: number; ids: string[]; a: Int32Array; b: Int32Array; reheat: number; linkDistance: number }
  | { type: 'drag'; version: number; i: number; x: number; y: number }
  | { type: 'release'; version: number; i: number };

export class LayoutClient {
  ids: string[] = [];
  x = new Float64Array(0);
  y = new Float64Array(0);
  alpha = 1;
  /** False until the first positions for the present graph have come back. */
  ready = false;
  onUpdate: () => void = () => {};
  private version = 0;
  private worker: Worker | null = null;
  private local: ForceLayout | null = null;
  private at = new Map<string, number>();

  constructor() {
    try {
      this.worker = new Worker(new URL('./layout.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<{ type: 'pos'; version: number; x: Float32Array; y: Float32Array; alpha: number }>) => {
        const m = e.data;
        if (m.version !== this.version) return;
        this.x = Float64Array.from(m.x);
        this.y = Float64Array.from(m.y);
        this.alpha = m.alpha;
        this.ready = true;
        this.onUpdate();
      };
    } catch {
      this.local = new ForceLayout();
    }
  }

  get settled(): boolean {
    return this.ready && this.alpha < 0.004;
  }

  setGraph(ids: string[], links: LayoutLink[], reheat: number, linkDistance = 34): void {
    this.version++;
    // Keep drawing the old positions of nodes that stay until the new ones arrive.
    const old = new Map<string, [number, number]>();
    this.ids.forEach((id, i) => old.set(id, [this.x[i], this.y[i]]));
    this.ids = ids;
    this.at = new Map(ids.map((id, i) => [id, i]));
    this.x = new Float64Array(ids.length).fill(NaN);
    this.y = new Float64Array(ids.length).fill(NaN);
    ids.forEach((id, i) => { const p = old.get(id); if (p) { this.x[i] = p[0]; this.y[i] = p[1]; } });
    this.ready = false;
    if (this.worker) {
      const a = Int32Array.from(links, (l) => l.a), b = Int32Array.from(links, (l) => l.b);
      this.worker.postMessage({ type: 'graph', version: this.version, ids, a, b, reheat, linkDistance } satisfies ToLayout, [a.buffer, b.buffer]);
    } else {
      const L = this.local!;
      L.setGraph(ids, links, reheat);
      L.linkDistance = linkDistance;
      this.pull();
    }
  }

  /** Run the local layout for a while (no-op with a worker). */
  step(budgetMs: number): void {
    if (!this.local || this.local.settled) return;
    this.local.run(budgetMs);
    this.pull();
  }

  private pull(): void {
    const L = this.local!;
    this.x = L.x.slice();
    this.y = L.y.slice();
    this.alpha = L.alpha;
    this.ready = true;
    this.onUpdate();
  }

  drag(i: number, x: number, y: number): void {
    this.x[i] = x;
    this.y[i] = y;
    if (this.worker) this.worker.postMessage({ type: 'drag', version: this.version, i, x, y } satisfies ToLayout);
    else {
      const L = this.local!;
      L.fixed[i] = 1; L.x[i] = x; L.y[i] = y; L.alpha = Math.max(L.alpha, 0.1);
    }
  }

  release(i: number): void {
    if (this.worker) this.worker.postMessage({ type: 'release', version: this.version, i } satisfies ToLayout);
    else this.local!.fixed[i] = 0;
  }

  index(id: string): number {
    return this.at.get(id) ?? -1;
  }

  nearest(px: number, py: number, r: number, visible?: (i: number) => boolean): number {
    let best = -1, bd = r * r;
    for (let i = 0; i < this.ids.length; i++) {
      if (visible && !visible(i)) continue;
      const dx = this.x[i] - px, dy = this.y[i] - py;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  bounds(only?: (i: number) => boolean): { x0: number; y0: number; x1: number; y1: number } | null {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < this.ids.length; i++) {
      if ((only && !only(i)) || Number.isNaN(this.x[i])) continue;
      x0 = Math.min(x0, this.x[i]); x1 = Math.max(x1, this.x[i]);
      y0 = Math.min(y0, this.y[i]); y1 = Math.max(y1, this.y[i]);
    }
    return x0 === Infinity ? null : { x0, y0, x1, y1 };
  }

  dispose(): void {
    this.worker?.terminate();
  }
}
