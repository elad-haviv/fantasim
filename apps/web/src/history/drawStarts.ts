/** The small markers that show where each starting people begins, drawn over the map while the History section is open. */
import { lonLatToXYZ } from '@fantasim/core';
import { projectXYZ, type Frame } from '@fantasim/render';

export interface StartPoint {
  /** In degrees. */
  lon: number;
  lat: number;
  /** A short label: the people's number in the list. */
  label: string;
  /** True for a place the user chose; false for one the simulator picked in the history on show. */
  chosen: boolean;
  /** The people being placed now. */
  active: boolean;
}

export function drawStarts(ctx: CanvasRenderingContext2D, F: Frame, points: StartPoint[]): void {
  ctx.save();
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const p of points) {
    const v = lonLatToXYZ(p.lon, p.lat);
    const s = projectXYZ(F, v[0], v[1], v[2]);
    if (!s) continue;
    const [x, y] = s;
    // A flag on a short pole: a filled pennant for a chosen place, an outline for one the simulator picked.
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(255, 252, 244, 0.95)';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y - 22);
    ctx.stroke();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#3a2a14';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = '#3a2a14';
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(x, y - 30, 20, 16, 3);
    ctx.fillStyle = p.active ? '#b4472a' : p.chosen ? '#3a2a14' : 'rgba(255, 252, 244, 0.95)';
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = p.active ? '#b4472a' : '#3a2a14';
    if (!p.chosen) ctx.setLineDash([3, 2]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = p.chosen || p.active ? '#fffcf4' : '#3a2a14';
    ctx.fillText(p.label, x + 10, y - 21.5);
  }
  ctx.restore();
}
