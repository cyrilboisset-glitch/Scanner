import type { TriMesh } from './mesh';

/** Plus petit rectangle englobant (aire minimale) d'un nuage de points 2D : [longueur, largeur, angle rad]. */
export function minAreaRect(pts: ArrayLike<number>): { a: number; b: number; angle: number } {
  const n = pts.length / 2;
  const idx = Array.from({ length: n }, (_, i) => i).sort((i, j) => pts[2 * i] - pts[2 * j] || pts[2 * i + 1] - pts[2 * j + 1]);
  const cross = (o: number, a: number, b: number) => (pts[2 * a] - pts[2 * o]) * (pts[2 * b + 1] - pts[2 * o + 1]) - (pts[2 * a + 1] - pts[2 * o + 1]) * (pts[2 * b] - pts[2 * o]);
  const lower: number[] = [], upper: number[] = [];
  for (const i of idx) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], i) <= 0) lower.pop(); lower.push(i); }
  for (let k = idx.length - 1; k >= 0; k--) { const i = idx[k]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], i) <= 0) upper.pop(); upper.push(i); }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  let best = { a: Infinity, b: Infinity, angle: 0, area: Infinity };
  for (let e = 0; e < hull.length; e++) {
    const p = hull[e], q = hull[(e + 1) % hull.length];
    const ang = Math.atan2(pts[2 * q + 1] - pts[2 * p + 1], pts[2 * q] - pts[2 * p]);
    const c = Math.cos(ang), s = Math.sin(ang);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const i of hull) { const x = pts[2 * i] * c + pts[2 * i + 1] * s, y = -pts[2 * i] * s + pts[2 * i + 1] * c; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const area = (x1 - x0) * (y1 - y0);
    if (area < best.area) best = { a: x1 - x0, b: y1 - y0, angle: ang, area };
  }
  return { a: Math.max(best.a, best.b), b: Math.min(best.a, best.b), angle: best.angle };
}

/** Rectangle englobant minimal dans le plan XY d'un maillage + hauteur Z. */
export function footprintRect(m: TriMesh): { length: number; width: number; height: number; angleDeg: number } {
  const P = m.positions; const xy = new Float64Array((P.length / 3) * 2);
  let z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < P.length / 3; i++) { xy[2 * i] = P[3 * i]; xy[2 * i + 1] = P[3 * i + 1]; z0 = Math.min(z0, P[3 * i + 2]); z1 = Math.max(z1, P[3 * i + 2]); }
  const r = minAreaRect(xy);
  return { length: r.a, width: r.b, height: z1 - z0, angleDeg: (r.angle * 180) / Math.PI };
}

/** Points d'intersection des arêtes du maillage avec le plan z = z0. */
export function slicePoints(m: TriMesh, z0: number): Float64Array {
  const P = m.positions, T = m.indices; const out: number[] = [];
  for (let t = 0; t < T.length; t += 3) {
    const v = [T[t] * 3, T[t + 1] * 3, T[t + 2] * 3];
    for (let e = 0; e < 3; e++) {
      const a = v[e], b = v[(e + 1) % 3];
      const za = P[a + 2] - z0, zb = P[b + 2] - z0;
      if ((za < 0 && zb >= 0) || (zb < 0 && za >= 0)) { const k = za / (za - zb); out.push(P[a] + k * (P[b] - P[a]), P[a + 1] + k * (P[b + 1] - P[a + 1])); }
    }
  }
  return Float64Array.from(out);
}

/** Ajustement de cercle aux moindres carrés (Kåsa) puis affinage ; renvoie centre, rayon et écart RMS. */
export function fitCircle(pts: ArrayLike<number>): { cx: number; cy: number; r: number; rms: number; n: number } | null {
  const n = pts.length / 2; if (n < 8) return null;
  let mx = 0, my = 0; for (let i = 0; i < n; i++) { mx += pts[2 * i]; my += pts[2 * i + 1]; } mx /= n; my /= n;
  let suu = 0, suv = 0, svv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (let i = 0; i < n; i++) { const u = pts[2 * i] - mx, v = pts[2 * i + 1] - my; suu += u * u; suv += u * v; svv += v * v; suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u; }
  const det = suu * svv - suv * suv; if (Math.abs(det) < 1e-12) return null;
  const rhs1 = 0.5 * (suuu + suvv), rhs2 = 0.5 * (svvv + svuu);
  const uc = (rhs1 * svv - rhs2 * suv) / det, vc = (suu * rhs2 - suv * rhs1) / det;
  const cx = uc + mx, cy = vc + my;
  let r = 0; for (let i = 0; i < n; i++) r += Math.hypot(pts[2 * i] - cx, pts[2 * i + 1] - cy); r /= n;
  let e = 0; for (let i = 0; i < n; i++) { const d = Math.hypot(pts[2 * i] - cx, pts[2 * i + 1] - cy) - r; e += d * d; }
  return { cx, cy, r, rms: Math.sqrt(e / n), n };
}
/** Diamètre d'une section circulaire à la hauteur z0 (mm), ou null si la section n'est pas circulaire. */
export function sliceDiameter(m: TriMesh, z0: number): { diameter: number; rms: number } | null {
  const f = fitCircle(slicePoints(m, z0)); if (!f) return null;
  return { diameter: 2 * f.r, rms: f.rms };
}
