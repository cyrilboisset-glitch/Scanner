import type { TriMesh } from '@core/mesh/mesh';
import { boundingBox } from '@core/mesh/mesh';

/** Vignette (logiciel, sans WebGL) : vue isométrique ombrée, algorithme du peintre. */
export function meshThumbnail(m: TriMesh, size = 160): string {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = '#1b2733'; g.fillRect(0, 0, size, size);
  const bb = boundingBox(m);
  const cx = (bb.min[0] + bb.max[0]) / 2, cy = (bb.min[1] + bb.max[1]) / 2, cz = (bb.min[2] + bb.max[2]) / 2;
  const ext = Math.max(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]) || 1;
  const az = -0.6, el = 0.55;
  const ca = Math.cos(az), sa = Math.sin(az), ce = Math.cos(el), se = Math.sin(el);
  const P = m.positions, T = m.indices;
  const n = P.length / 3;
  const X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n);
  const k = (size * 0.78) / (ext * 1.2);
  for (let i = 0; i < n; i++) {
    const x = P[3 * i] - cx, y = P[3 * i + 1] - cy, z = P[3 * i + 2] - cz;
    const x1 = x * ca - y * sa, y1 = x * sa + y * ca;
    X[i] = size / 2 + x1 * k; Y[i] = size / 2 - (z * ce + y1 * se) * k; Z[i] = y1 * ce - z * se; // profondeur
  }
  const nT = T.length / 3;
  const order = Array.from({ length: nT }, (_, i) => i);
  const depth = (t: number) => Z[T[3 * t]] + Z[T[3 * t + 1]] + Z[T[3 * t + 2]];
  const d = new Float32Array(nT); for (let t = 0; t < nT; t++) d[t] = depth(t);
  order.sort((a, b) => d[b] - d[a]);
  for (const t of order) {
    const a = T[3 * t], b = T[3 * t + 1], cc = T[3 * t + 2];
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * cc] - P[3 * a], vy = P[3 * cc + 1] - P[3 * a + 1], vz = P[3 * cc + 2] - P[3 * a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const lit = Math.max(0, nx * -0.4 + ny * -0.5 + nz * 0.76) * 0.75 + 0.25;
    const v = Math.round(60 + 170 * lit);
    g.fillStyle = `rgb(${v * 0.55 | 0},${v * 0.85 | 0},${v})`;
    g.beginPath(); g.moveTo(X[a], Y[a]); g.lineTo(X[b], Y[b]); g.lineTo(X[cc], Y[cc]); g.closePath(); g.fill();
    g.strokeStyle = g.fillStyle; g.lineWidth = 0.6; g.stroke();
  }
  return c.toDataURL('image/jpeg', 0.8);
}
