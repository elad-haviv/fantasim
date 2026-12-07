/**
 * A force layout for the world graph: nodes push each other apart (Barnes-Hut, so thousands stay
 * quick), links pull their ends together, and a weak pull keeps loose nodes near the middle.
 * It is plain code with no DOM, stepped a little each frame by the caller within a time budget.
 *
 * Positions are kept by id across `setGraph` calls, so when the year changes the nodes that are
 * still there stay where they were and only the new ones find a place (next to a neighbour that
 * already has one).
 */
import { keyed } from '@fantasim/core';

export interface LayoutLink {
  a: number;
  b: number;
}

interface Quad {
  x0: number; y0: number; size: number;
  /** Total mass and centre of mass. */
  m: number; cx: number; cy: number;
  /** A leaf holds one node (or several at the same spot); an inner quad has four children. */
  node: number;
  kids: (Quad | null)[] | null;
}

const THETA2 = 0.81; // Barnes-Hut opening angle 0.9, squared

export class ForceLayout {
  ids: string[] = [];
  x = new Float64Array(0);
  y = new Float64Array(0);
  vx = new Float64Array(0);
  vy = new Float64Array(0);
  /** Pinned nodes (being dragged) do not move. */
  fixed = new Uint8Array(0);
  links: LayoutLink[] = [];
  degree = new Uint16Array(0);
  alpha = 1;
  alphaMin = 0.004;
  /** How far nodes push each other apart, and the rest length of a link. */
  charge = -38;
  linkDistance = 34;
  private kept = new Map<string, [number, number]>();
  private pool: Quad[] = [];
  private used = 0;

  /** Replace the nodes and links. Positions of ids seen before are kept. */
  setGraph(ids: string[], links: LayoutLink[], reheat = 0.35): void {
    for (let i = 0; i < this.ids.length; i++) this.kept.set(this.ids[i], [this.x[i], this.y[i]]);
    const n = ids.length;
    this.ids = ids;
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.vx = new Float64Array(n);
    this.vy = new Float64Array(n);
    this.fixed = new Uint8Array(n);
    this.links = links;
    this.degree = new Uint16Array(n);
    for (const l of links) { this.degree[l.a]++; this.degree[l.b]++; }
    const placed = new Uint8Array(n);
    let fresh = 0;
    for (let i = 0; i < n; i++) {
      const k = this.kept.get(ids[i]);
      if (k) { this.x[i] = k[0]; this.y[i] = k[1]; placed[i] = 1; } else fresh++;
    }
    // New nodes go next to a placed neighbour, a few rounds deep, then anywhere on a spiral.
    for (let round = 0; round < 4 && fresh; round++) {
      for (const l of this.links) {
        for (const [from, to] of [[l.a, l.b], [l.b, l.a]]) {
          if (placed[to] !== 1 || placed[from]) continue;
          const ang = keyed('graph-place', ids[from]) * Math.PI * 2;
          this.x[from] = this.x[to] + Math.cos(ang) * this.linkDistance * 0.7;
          this.y[from] = this.y[to] + Math.sin(ang) * this.linkDistance * 0.7;
          placed[from] = 2;
          fresh--;
        }
      }
      for (let i = 0; i < n; i++) if (placed[i] === 2) placed[i] = 1;
    }
    for (let i = 0; i < n; i++) {
      if (placed[i]) continue;
      const r = 12 * Math.sqrt(0.5 + keyed('graph-r', ids[i]) * n);
      const ang = keyed('graph-a', ids[i]) * Math.PI * 2;
      this.x[i] = Math.cos(ang) * r;
      this.y[i] = Math.sin(ang) * r;
    }
    const anyKept = n > 0 && ids.some((id) => this.kept.has(id));
    this.alpha = anyKept ? Math.max(this.alpha, reheat) : 1;
  }

  index(id: string): number {
    return this.ids.indexOf(id);
  }

  get settled(): boolean {
    return this.alpha < this.alphaMin;
  }

  /** Run ticks until `budgetMs` is spent or the layout settles. Returns the ticks run. */
  run(budgetMs: number, maxTicks = 300): number {
    const t0 = performance.now();
    let ticks = 0;
    while (!this.settled && ticks < maxTicks) {
      this.tick();
      ticks++;
      if (performance.now() - t0 > budgetMs) break;
    }
    return ticks;
  }

  tick(): void {
    const n = this.ids.length;
    if (!n) { this.alpha = 0; return; }
    const { x, y, vx, vy, alpha } = this;
    // Links: a spring towards the rest length, stronger for nodes with few links.
    for (const l of this.links) {
      const dx = x[l.b] + vx[l.b] - x[l.a] - vx[l.a] || 1e-3, dy = y[l.b] + vy[l.b] - y[l.a] - vy[l.a] || 1e-3;
      const d = Math.sqrt(dx * dx + dy * dy);
      const s = 1 / Math.min(this.degree[l.a], this.degree[l.b]);
      const f = ((d - this.linkDistance) / d) * alpha * s;
      const ba = this.degree[l.a] / (this.degree[l.a] + this.degree[l.b]);
      vx[l.b] -= dx * f * ba; vy[l.b] -= dy * f * ba;
      vx[l.a] += dx * f * (1 - ba); vy[l.a] += dy * f * (1 - ba);
    }
    // Repulsion through a quadtree.
    const root = this.build();
    for (let i = 0; i < n; i++) this.repel(root, i, alpha);
    // A weak pull to the middle keeps islands from drifting away.
    const g = 0.012 * alpha;
    for (let i = 0; i < n; i++) {
      // Loose nodes with no links at all are pulled in harder, so they ring the graph instead of scattering.
      const gi = this.degree[i] ? g : g * 4;
      vx[i] -= x[i] * gi; vy[i] -= y[i] * gi;
      if (this.fixed[i]) { vx[i] = vy[i] = 0; continue; }
      vx[i] *= 0.6; vy[i] *= 0.6;
      x[i] += vx[i]; y[i] += vy[i];
    }
    // Big graphs cool faster: they need fewer, dearer steps to look settled.
    this.alpha += (0 - this.alpha) * (n > 2500 ? 0.04 : 0.0228);
  }

  private quad(x0: number, y0: number, size: number): Quad {
    let q = this.pool[this.used];
    if (!q) q = this.pool[this.used] = { x0: 0, y0: 0, size: 0, m: 0, cx: 0, cy: 0, node: -1, kids: null };
    this.used++;
    q.x0 = x0; q.y0 = y0; q.size = size; q.m = 0; q.cx = 0; q.cy = 0; q.node = -1; q.kids = null;
    return q;
  }

  private build(): Quad {
    const { x, y } = this;
    const n = this.ids.length;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      if (x[i] < x0) x0 = x[i]; if (x[i] > x1) x1 = x[i];
      if (y[i] < y0) y0 = y[i]; if (y[i] > y1) y1 = y[i];
    }
    this.used = 0;
    const root = this.quad(x0, y0, Math.max(x1 - x0, y1 - y0, 1) + 1);
    for (let i = 0; i < n; i++) this.insert(root, i, 0);
    this.mass(root);
    return root;
  }

  private insert(q: Quad, i: number, depth: number): void {
    for (;;) {
      if (!q.kids) {
        if (q.node < 0 && q.m === 0) { q.node = i; q.m = 1; return; }
        if (depth > 40) { q.m++; return; } // many nodes on one spot: count them here
        const old = q.node;
        q.node = -1;
        q.kids = [null, null, null, null];
        if (old >= 0) this.into(q, old, depth);
      }
      q.m++;
      const h = q.size / 2;
      const k = (this.x[i] >= q.x0 + h ? 1 : 0) + (this.y[i] >= q.y0 + h ? 2 : 0);
      if (!q.kids[k]) {
        const c = this.quad(q.x0 + (k & 1 ? h : 0), q.y0 + (k & 2 ? h : 0), h);
        c.node = i; c.m = 1;
        q.kids[k] = c;
        return;
      }
      q = q.kids[k]!;
      depth++;
    }
  }

  private into(q: Quad, i: number, depth: number): void {
    const h = q.size / 2;
    const k = (this.x[i] >= q.x0 + h ? 1 : 0) + (this.y[i] >= q.y0 + h ? 2 : 0);
    const c = this.quad(q.x0 + (k & 1 ? h : 0), q.y0 + (k & 2 ? h : 0), h);
    c.node = i; c.m = 1;
    q.kids![k] = c;
    void depth;
  }

  /** Masses and centres of mass, bottom up. Leaves count their nodes. */
  private mass(q: Quad): void {
    if (!q.kids) {
      q.cx = this.x[q.node]; q.cy = this.y[q.node];
      return;
    }
    let m = 0, cx = 0, cy = 0;
    for (const c of q.kids) {
      if (!c) continue;
      this.mass(c);
      m += c.m; cx += c.cx * c.m; cy += c.cy * c.m;
    }
    q.m = m; q.cx = cx / m; q.cy = cy / m;
  }

  private repel(q: Quad, i: number, alpha: number): void {
    const stack: Quad[] = [q];
    const xi = this.x[i], yi = this.y[i];
    const k = this.charge * alpha;
    while (stack.length) {
      const c = stack.pop()!;
      let dx = c.cx - xi, dy = c.cy - yi;
      let d2 = dx * dx + dy * dy;
      if (!c.kids) {
        if (c.node === i && c.m === 1) continue;
        if (d2 < 1e-6) { dx = keyed('jx', i, c.node) - 0.5; dy = keyed('jy', i, c.node) - 0.5; d2 = dx * dx + dy * dy; }
      } else if ((c.size * c.size) / d2 >= THETA2) {
        for (const kid of c.kids) if (kid) stack.push(kid);
        continue;
      }
      if (d2 < 25) d2 = Math.sqrt(25 * d2);
      const w = (k * (c.node === i ? c.m - 1 : c.m)) / d2;
      this.vx[i] += dx * w; this.vy[i] += dy * w;
    }
  }

  /** The node nearest a point, within `r`. */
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
      if (only && !only(i)) continue;
      x0 = Math.min(x0, this.x[i]); x1 = Math.max(x1, this.x[i]);
      y0 = Math.min(y0, this.y[i]); y1 = Math.max(y1, this.y[i]);
    }
    return x0 === Infinity ? null : { x0, y0, x1, y1 };
  }
}
