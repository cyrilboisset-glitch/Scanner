import type { PreparedView } from '../pipeline/reconstruct';
import type { Grid } from './hull';
import { cameraCenterFromPose } from './util';

export interface PhotoOptions {
  refCount?: number;       // nombre de vues de référence (défaut 16)
  neighbors?: number;      // voisines par référence (défaut 3)
  planes?: number;         // plans de balayage (défaut 28)
  maxDepthMm?: number;     // profondeur max sous la surface de l'enveloppe (mm, défaut 14)
  window?: number;         // demi-fenêtre NCC (défaut 3 → 7×7)
  minNCC?: number;         // seuil de confiance (défaut 0.82)
  tau?: number;            // troncature TSDF (mm, défaut 1.6)
  minViews?: number;       // nombre min de vues concordantes pour modifier un voxel (défaut 2)
  scale?: number;          // facteur de réduction des images pour le balayage (défaut 0.5)
  onProgress?: (stage: string, frac: number) => void;
  cancelled?: () => boolean;
}
export interface PhotoStats { refs: number; confidentPixels: number; totalPixels: number; carvedVoxels: number; timeMs: number }

interface GrayF { data: Float32Array; w: number; h: number; fx: number; fy: number; cx: number; cy: number }

function toGrayF(v: PreparedView, scale: number): GrayF {
  const w = Math.max(8, Math.round(v.width * scale)), h = Math.max(8, Math.round(v.height * scale));
  const out = new Float32Array(w * h);
  const sx = v.width / w, sy = v.height / h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // moyenne de blocs
    let s = 0, n = 0;
    const x0 = Math.floor(x * sx), x1 = Math.min(v.width, Math.ceil((x + 1) * sx)), y0 = Math.floor(y * sy), y1 = Math.min(v.height, Math.ceil((y + 1) * sy));
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const i = (yy * v.width + xx) * 3; s += 0.299 * v.rgb[i] + 0.587 * v.rgb[i + 1] + 0.114 * v.rgb[i + 2]; n++; }
    out[y * w + x] = s / n;
  }
  return { data: out, w, h, fx: v.K.fx / sx, fy: v.K.fy / sy, cx: (v.K.cx + 0.5) / sx - 0.5, cy: (v.K.cy + 0.5) / sy - 0.5 };
}

function sampleField(f: Float32Array, g: Grid, x: number, y: number, z: number): number {
  const fx = (x - g.ox) / g.h, fy = (y - g.oy) / g.h, fz = (z - g.oz) / g.h;
  if (fx < 0 || fy < 0 || fz < 0 || fx > g.nx - 1.001 || fy > g.ny - 1.001 || fz > g.nz - 1.001) return -1e3;
  const i = fx | 0, j = fy | 0, k = fz | 0, a = fx - i, b = fy - j, c = fz - k;
  const o = i + g.nx * (j + g.ny * k), sy = g.nx, sz = g.nx * g.ny;
  const l0 = f[o] * (1 - a) + f[o + 1] * a, l1 = f[o + sy] * (1 - a) + f[o + sy + 1] * a;
  const l2 = f[o + sz] * (1 - a) + f[o + sz + 1] * a, l3 = f[o + sz + sy] * (1 - a) + f[o + sz + sy + 1] * a;
  return (l0 * (1 - b) + l1 * b) * (1 - c) + (l2 * (1 - b) + l3 * b) * c;
}

/** Profondeur (z caméra) de la première intersection rayon/enveloppe par « sphere tracing » ; Infinity si aucune. */
function hullFrontDepth(field: Float32Array, g: Grid, C: number[], dir: number[], tMin: number, tMax: number): number {
  let t = tMin;
  for (let it = 0; it < 200 && t < tMax; it++) {
    const f = sampleField(field, g, C[0] + t * dir[0], C[1] + t * dir[1], C[2] + t * dir[2]);
    if (f > 0) {
      // raffinement par dichotomie entre t - pas et t
      let lo = Math.max(tMin, t - Math.max(g.h, 0.5)), hi = t;
      for (let k = 0; k < 8; k++) { const m = (lo + hi) / 2; if (sampleField(field, g, C[0] + m * dir[0], C[1] + m * dir[1], C[2] + m * dir[2]) > 0) hi = m; else lo = m; }
      return hi;
    }
    t += Math.max(g.h * 0.6, Math.min(-f * 0.9, 20));
  }
  return Infinity;
}

function boxSum(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = 0; x <= Math.min(r, w - 1); x++) s += src[y * w + x];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = s;
      const add = x + r + 1, sub = x - r;
      if (add < w) s += src[y * w + add];
      if (sub >= 0) s -= src[y * w + sub];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = 0; y <= Math.min(r, h - 1); y++) s += tmp[y * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s;
      const add = y + r + 1, sub = y - r;
      if (add < h) s += tmp[add * w + x];
      if (sub >= 0) s -= tmp[sub * w + x];
    }
  }
  return out;
}

/**
 * Raffinement photométrique par carving : balayage de plans NCC (profondeur bornée par l'enveloppe) sur des vues de
 * référence, fusion TSDF multi-vues ; ne peut qu'ENLEVER de la matière à l'intérieur de l'enveloppe (jamais en ajouter).
 */
export function photometricRefine(hullField: Float32Array, g: Grid, views: PreparedView[], opt: PhotoOptions = {}): { field: Float32Array; stats: PhotoStats } {
  const t0 = Date.now();
  const nRef = Math.min(opt.refCount ?? 16, views.length);
  const nNb = opt.neighbors ?? 3, D = opt.planes ?? 28, maxD = opt.maxDepthMm ?? 14, wr = opt.window ?? 3;
  const minNCC = opt.minNCC ?? 0.82, tau = opt.tau ?? 1.6, minViews = opt.minViews ?? 2, scale = opt.scale ?? 0.5;
  const prog = opt.onProgress ?? (() => {});
  const gray = views.map((v) => toGrayF(v, scale));
  const centers = views.map((v) => cameraCenterFromPose(v.pose));
  const dirs = centers.map((c) => { const n = Math.hypot(c[0], c[1], c[2]) || 1; return [c[0] / n, c[1] / n, c[2] / n]; });
  const angle = (a: number, b: number) => Math.acos(Math.max(-1, Math.min(1, dirs[a][0] * dirs[b][0] + dirs[a][1] * dirs[b][1] + dirs[a][2] * dirs[b][2]))) * 180 / Math.PI;
  // vues de référence : échantillonnage du point le plus éloigné sur la sphère des directions
  const refs: number[] = [0];
  const minD = views.map((_, i) => angle(i, 0));
  while (refs.length < nRef) { let bi = -1, bv = -1; minD.forEach((d, i) => { if (d > bv) { bv = d; bi = i; } }); refs.push(bi); minD.forEach((_, i) => { minD[i] = Math.min(minD[i], angle(i, bi)); }); }

  const nBand = g.nx * g.ny * g.nz;
  const sum = new Float32Array(nBand), wsum = new Float32Array(nBand), cnt = new Uint8Array(nBand);
  let confident = 0, total = 0;
  const N = (2 * wr + 1) ** 2;

  type Depth = { d: Float32Array; c: Float32Array; w: number; h: number; ref: number };
  const depthMaps: Depth[] = [];
  refs.forEach((ri, rIdx) => {
    if (opt.cancelled?.()) throw new Error('annulé');
    const v = views[ri], G = gray[ri], w = G.w, h = G.h;
    const C = centers[ri];
    const R = v.pose.R;
    // direction rayon (z-profondeur = 1) dans le repère planche : Rᵀ (xn, yn, 1)
    const rayDir = (x: number, y: number) => { const xn = (x - G.cx) / G.fx, yn = (y - G.cy) / G.fy; return [R[0] * xn + R[3] * yn + R[6], R[1] * xn + R[4] * yn + R[7], R[2] * xn + R[5] * yn + R[8]]; };
    // profondeur avant de l'enveloppe
    const dFront = new Float32Array(w * h).fill(Infinity);
    let x0 = w, x1 = -1, y0 = h, y1 = -1;
    const zc = Math.hypot(...C);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dir = rayDir(x, y);
      const d = hullFrontDepth(hullField, g, C, dir, Math.max(5, zc - 200), zc + 200);
      if (isFinite(d)) { dFront[y * w + x] = d; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < 0) return;
    x0 = Math.max(0, x0 - wr - 1); y0 = Math.max(0, y0 - wr - 1); x1 = Math.min(w - 1, x1 + wr + 1); y1 = Math.min(h - 1, y1 + wr + 1);
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const Ir = new Float32Array(bw * bh), Ir2 = new Float32Array(bw * bh);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const v0 = G.data[(y + y0) * w + x + x0]; Ir[y * bw + x] = v0; Ir2[y * bw + x] = v0 * v0; }
    const sI = boxSum(Ir, bw, bh, wr), sI2 = boxSum(Ir2, bw, bh, wr);
    // voisines
    const nb = views.map((_, i) => i).filter((i) => i !== ri).map((i) => ({ i, a: angle(ri, i) })).filter((o) => o.a >= 5 && o.a <= 40).sort((p, q) => Math.abs(p.a - 15) - Math.abs(q.a - 15)).slice(0, nNb);
    if (nb.length < 2) return;
    const best = new Float32Array(bw * bh).fill(-2), bestK = new Int16Array(bw * bh).fill(-1), second = new Float32Array(bw * bh).fill(-2);
    const scores: Float32Array[] = []; // pour la distinctivité : on garde tout le profil par pixel
    const prof = new Float32Array(bw * bh * D).fill(-2);
    const dStep = maxD / (D - 1);
    const W = new Float32Array(bw * bh), W2 = new Float32Array(bw * bh), IW = new Float32Array(bw * bh);
    void scores;
    for (let k = 0; k < D; k++) {
      const nccN: Float32Array[] = [];
      for (const o of nb) {
        const Gn = gray[o.i], Rn = views[o.i].pose.R, tn = views[o.i].pose.t;
        for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
          const p = y * bw + x, df = dFront[(y + y0) * w + x + x0];
          if (!isFinite(df)) { W[p] = -1; continue; }
          const d = df + k * dStep;
          const dir = rayDir(x + x0, y + y0);
          const X = C[0] + d * dir[0], Y = C[1] + d * dir[1], Z = C[2] + d * dir[2];
          const pxc = Rn[0] * X + Rn[1] * Y + Rn[2] * Z + tn[0], pyc = Rn[3] * X + Rn[4] * Y + Rn[5] * Z + tn[1], pzc = Rn[6] * X + Rn[7] * Y + Rn[8] * Z + tn[2];
          if (pzc < 5) { W[p] = -1; continue; }
          const u = Gn.fx * pxc / pzc + Gn.cx, vv = Gn.fy * pyc / pzc + Gn.cy;
          if (u < 0 || vv < 0 || u > Gn.w - 1.001 || vv > Gn.h - 1.001) { W[p] = -1; continue; }
          const ix = u | 0, iy = vv | 0, fx = u - ix, fy = vv - iy, q = iy * Gn.w + ix;
          const val = (Gn.data[q] * (1 - fx) + Gn.data[q + 1] * fx) * (1 - fy) + (Gn.data[q + Gn.w] * (1 - fx) + Gn.data[q + Gn.w + 1] * fx) * fy;
          W[p] = val;
        }
        for (let p = 0; p < W.length; p++) { W2[p] = W[p] * W[p]; IW[p] = W[p] * Ir[p]; }
        const sW = boxSum(W, bw, bh, wr), sW2 = boxSum(W2, bw, bh, wr), sIW = boxSum(IW, bw, bh, wr);
        const ncc = new Float32Array(bw * bh);
        for (let p = 0; p < ncc.length; p++) {
          if (W[p] < 0) { ncc[p] = -2; continue; }
          const vi = sI2[p] - (sI[p] * sI[p]) / N, vw = sW2[p] - (sW[p] * sW[p]) / N;
          if (vi < 25 * N || vw < 25 * N * 0.3) { ncc[p] = -2; continue; } // pas de texture
          ncc[p] = (sIW[p] - (sI[p] * sW[p]) / N) / Math.sqrt(vi * vw + 1e-6);
        }
        nccN.push(ncc);
      }
      for (let p = 0; p < bw * bh; p++) {
        // moyenne des 2 meilleures voisines (tolère une occultation)
        const vals = nccN.map((a) => a[p]).sort((a, b) => b - a);
        if (vals[1] <= -2) { prof[p * D + k] = -2; continue; }
        const s = (vals[0] + vals[1]) / 2;
        prof[p * D + k] = s;
        if (s > best[p]) { second[p] = best[p]; best[p] = s; bestK[p] = k; } else if (s > second[p]) second[p] = s;
      }
      prog(`Photométrie (réf. ${rIdx + 1}/${refs.length})`, (rIdx + (k + 1) / D) / refs.length);
    }
    // carte de profondeur + confiance
    const dm = new Float32Array(w * h).fill(0), cm = new Float32Array(w * h);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const p = y * bw + x, k = bestK[p];
      const df = dFront[(y + y0) * w + x + x0];
      if (!isFinite(df)) continue;
      total++;
      if (k < 0 || best[p] < minNCC) continue;
      // distinctivité : meilleur score hors voisinage ±2 plans
      let alt = -2;
      for (let q = 0; q < D; q++) if (Math.abs(q - k) > 2 && prof[p * D + q] > alt) alt = prof[p * D + q];
      if (best[p] - alt < 0.06) continue;
      if (k >= D - 1) continue; // en butée : pas fiable
      // interpolation parabolique de la profondeur
      let kk = k;
      if (k > 0 && k < D - 1) { const a = prof[p * D + k - 1], b = prof[p * D + k], c = prof[p * D + k + 1]; const den = a - 2 * b + c; if (a > -2 && c > -2 && Math.abs(den) > 1e-6) kk = k + Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)); }
      dm[(y + y0) * w + x + x0] = df + kk * dStep;
      cm[(y + y0) * w + x + x0] = (best[p] - minNCC) / (1 - minNCC) * 0.7 + 0.3;
      confident++;
    }
    depthMaps.push({ d: dm, c: cm, w, h, ref: ri });
  });

  // ---- fusion TSDF (voxel-centrique, bande autour de l'enveloppe) ----
  const bandLo = -3 * g.h - tau, bandHi = maxD + tau;
  let idx = 0;
  for (let k = 0; k < g.nz; k++) {
    if (opt.cancelled?.()) throw new Error('annulé');
    const z = g.oz + k * g.h;
    for (let j = 0; j < g.ny; j++) {
      const y = g.oy + j * g.h;
      for (let i = 0; i < g.nx; i++, idx++) {
        const f = hullField[idx];
        if (f < bandLo || f > bandHi || z < 0.3) continue;
        const x = g.ox + i * g.h;
        for (const dmap of depthMaps) {
          const v = views[dmap.ref], R = v.pose.R, t = v.pose.t, G = gray[dmap.ref];
          const pz = R[6] * x + R[7] * y + R[8] * z + t[2];
          if (pz < 5) continue;
          const u = G.fx * (R[0] * x + R[1] * y + R[2] * z + t[0]) / pz + G.cx, vv = G.fy * (R[3] * x + R[4] * y + R[5] * z + t[1]) / pz + G.cy;
          const ix = Math.round(u), iy = Math.round(vv);
          if (ix < 0 || iy < 0 || ix >= dmap.w || iy >= dmap.h) continue;
          const p = iy * dmap.w + ix, dobs = dmap.d[p];
          if (dobs <= 0) continue;
          const phi = pz - dobs; // >0 : derrière la surface observée (dedans)
          if (phi > tau) continue; // occulté
          const w0 = dmap.c[p];
          sum[idx] += w0 * Math.max(-tau, phi); wsum[idx] += w0; cnt[idx]++;
        }
      }
    }
    prog('Fusion TSDF', (k + 1) / g.nz);
  }
  const out = new Float32Array(hullField);
  let carved = 0;
  for (let q = 0; q < nBand; q++) {
    if (cnt[q] >= minViews && wsum[q] > 0.5) {
      const fp = sum[q] / wsum[q];
      if (fp < out[q]) { if (out[q] > 0 && fp <= 0) carved++; out[q] = fp; }
    }
  }
  return { field: out, stats: { refs: refs.length, confidentPixels: confident, totalPixels: total, carvedVoxels: carved, timeMs: Date.now() - t0 } };
}
