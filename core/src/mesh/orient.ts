import type { TriMesh } from './mesh';

export interface OrientResult { mesh: TriMesh; rotation: number[]; overhangArea: number; contactArea: number; height: number; candidates: number }

function rotAligning(d: [number, number, number]): number[] {
  // rotation R telle que R d = (0,0,-1)
  const t: [number, number, number] = [0, 0, -1];
  const c = d[0] * t[0] + d[1] * t[1] + d[2] * t[2];
  if (c > 0.999999) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (c < -0.999999) return [1, 0, 0, 0, -1, 0, 0, 0, -1];
  const v: [number, number, number] = [d[1] * t[2] - d[2] * t[1], d[2] * t[0] - d[0] * t[2], d[0] * t[1] - d[1] * t[0]];
  const k = 1 / (1 + c);
  return [1 - k * (v[1] * v[1] + v[2] * v[2]), k * v[0] * v[1] - v[2], k * v[0] * v[2] + v[1],
    k * v[0] * v[1] + v[2], 1 - k * (v[0] * v[0] + v[2] * v[2]), k * v[1] * v[2] - v[0],
    k * v[0] * v[2] - v[1], k * v[1] * v[2] + v[0], 1 - k * (v[0] * v[0] + v[1] * v[1])];
}

/**
 * Orientation d'impression : minimise la surface en surplomb (> 45°) avec une base stable.
 * Candidats : 6 axes, 48 directions de Fibonacci, normales planes dominantes. Résultat posé sur z = 0, centré en XY.
 */
export function orientForPrinting(m: TriMesh, overhangDeg = 45): OrientResult {
  const P = m.positions, T = m.indices, nT = T.length / 3;
  const nrm = new Float32Array(nT * 3), area = new Float32Array(nT);
  let total = 0;
  for (let t = 0; t < nT; t++) {
    const a = T[3 * t] * 3, b = T[3 * t + 1] * 3, c = T[3 * t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    area[t] = 0.5 * l; total += area[t];
    if (l > 0) { nrm[3 * t] = nx / l; nrm[3 * t + 1] = ny / l; nrm[3 * t + 2] = nz / l; }
  }
  const cands: [number, number, number][] = [[0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
  const N = 48, ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) { const z = 1 - (2 * (i + 0.5)) / N, r = Math.sqrt(1 - z * z); cands.push([r * Math.cos(ga * i), r * Math.sin(ga * i), z]); }
  // normales planes dominantes (quantifiées)
  const buckets = new Map<string, { n: [number, number, number]; a: number }>();
  for (let t = 0; t < nT; t++) {
    const key = [Math.round(nrm[3 * t] * 12), Math.round(nrm[3 * t + 1] * 12), Math.round(nrm[3 * t + 2] * 12)].join(',');
    const e = buckets.get(key) ?? { n: [0, 0, 0] as [number, number, number], a: 0 };
    e.n[0] += nrm[3 * t] * area[t]; e.n[1] += nrm[3 * t + 1] * area[t]; e.n[2] += nrm[3 * t + 2] * area[t]; e.a += area[t]; buckets.set(key, e);
  }
  [...buckets.values()].sort((x, y) => y.a - x.a).slice(0, 8).forEach((e) => { if (e.a > total * 0.03) { const l = Math.hypot(...e.n) || 1; cands.push([e.n[0] / l, e.n[1] / l, e.n[2] / l]); } });
  const sinA = Math.sin((overhangDeg * Math.PI) / 180);
  let best: { d: [number, number, number]; score: number; over: number; contact: number; h: number } | null = null;
  for (const d of cands) {
    // d = direction « vers le plateau » ; la hauteur d'un sommet = -(p·d)... on mesure le long de -d
    let minH = Infinity, maxH = -Infinity;
    for (let i = 0; i < P.length; i += 3) { const h = -(P[i] * d[0] + P[i + 1] * d[1] + P[i + 2] * d[2]); if (h < minH) minH = h; if (h > maxH) maxH = h; }
    let over = 0, contact = 0;
    for (let t = 0; t < nT; t++) {
      const dn = nrm[3 * t] * d[0] + nrm[3 * t + 1] * d[1] + nrm[3 * t + 2] * d[2];
      if (dn > 0.97) {
        const a = T[3 * t] * 3;
        const h = -(P[a] * d[0] + P[a + 1] * d[1] + P[a + 2] * d[2]);
        if (h - minH < 0.4) { contact += area[t]; continue; }
      }
      if (dn > sinA) over += area[t];
    }
    const height = maxH - minH;
    const score = over + (contact < 25 ? 2000 : 0) - Math.min(contact, 2000) * 0.15 + height * 0.3;
    if (!best || score < best.score) best = { d, score, over, contact, h: height };
  }
  const R = rotAligning(best!.d);
  const out = new Float32Array(P.length);
  let mnz = Infinity, sx = 0, sy = 0, mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity;
  for (let i = 0; i < P.length; i += 3) {
    const x = R[0] * P[i] + R[1] * P[i + 1] + R[2] * P[i + 2], y = R[3] * P[i] + R[4] * P[i + 1] + R[5] * P[i + 2], z = R[6] * P[i] + R[7] * P[i + 1] + R[8] * P[i + 2];
    out[i] = x; out[i + 1] = y; out[i + 2] = z;
    if (z < mnz) mnz = z; if (x < mnx) mnx = x; if (x > mxx) mxx = x; if (y < mny) mny = y; if (y > mxy) mxy = y;
  }
  sx = (mnx + mxx) / 2; sy = (mny + mxy) / 2;
  for (let i = 0; i < out.length; i += 3) { out[i] -= sx; out[i + 1] -= sy; out[i + 2] -= mnz; }
  return { mesh: { positions: out, indices: m.indices }, rotation: R, overhangArea: best!.over, contactArea: best!.contact, height: best!.h, candidates: cands.length };
}
