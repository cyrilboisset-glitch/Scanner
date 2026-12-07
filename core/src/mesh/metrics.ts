import { TriBVH } from './bvh';
import type { TriMesh } from './mesh';
import { boundingBox, meshVolume } from './mesh';

/** Échantillonnage de points sur la surface (pondéré par l'aire, déterministe). */
export function sampleSurface(m: TriMesh, n: number, seed = 5): Float32Array {
  const P = m.positions, T = m.indices, nT = T.length / 3;
  const cum = new Float64Array(nT);
  let tot = 0;
  for (let i = 0; i < nT; i++) {
    const a = T[3 * i] * 3, b = T[3 * i + 1] * 3, c = T[3 * i + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    tot += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    cum[i] = tot;
  }
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const out = new Float32Array(3 * n);
  for (let k = 0; k < n; k++) {
    const r = rnd() * tot;
    let lo = 0, hi = nT - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < r) lo = mid + 1; else hi = mid; }
    const a = T[3 * lo] * 3, b = T[3 * lo + 1] * 3, c = T[3 * lo + 2] * 3;
    let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
    for (let d = 0; d < 3; d++) out[3 * k + d] = P[a + d] + u * (P[b + d] - P[a + d]) + v * (P[c + d] - P[a + d]);
  }
  return out;
}

export interface DistStats { mean: number; rms: number; max: number; p95: number }
function stats(d: number[]): DistStats {
  const s = [...d].sort((a, b) => a - b);
  let sum = 0, sq = 0; for (const v of d) { sum += v; sq += v * v; }
  return { mean: sum / d.length, rms: Math.sqrt(sq / d.length), max: s[s.length - 1], p95: s[Math.floor(s.length * 0.95)] };
}
/** Distances surface→surface (mm) dans les deux sens, sans alignement. */
export function compareMeshes(test: TriMesh, ref: TriMesh, n = 20000) {
  const bvhRef = new TriBVH(ref), bvhTest = new TriBVH(test);
  const pt = sampleSurface(test, n), pr = sampleSurface(ref, n);
  const d1: number[] = [], d2: number[] = [];
  for (let i = 0; i < n; i++) { d1.push(bvhRef.distance(pt[3 * i], pt[3 * i + 1], pt[3 * i + 2])); d2.push(bvhTest.distance(pr[3 * i], pr[3 * i + 1], pr[3 * i + 2])); }
  const a = stats(d1), b = stats(d2);
  const bbT = boundingBox(test), bbR = boundingBox(ref);
  const dimsT = [0, 1, 2].map((k) => bbT.max[k] - bbT.min[k]), dimsR = [0, 1, 2].map((k) => bbR.max[k] - bbR.min[k]);
  return {
    toRef: a, fromRef: b,
    hausdorff: Math.max(a.max, b.max), meanSym: (a.mean + b.mean) / 2,
    dimsTest: dimsT, dimsRef: dimsR, dimErr: dimsT.map((v, k) => v - dimsR[k]),
    volumeTest: meshVolume(test), volumeRef: meshVolume(ref),
  };
}
