import type { Intrinsics, Pose } from '../camera/model';
import { projectionMatrix } from '../camera/model';

export interface HullView {
  pose: Pose;
  K: Intrinsics;           // sténopé, mêmes dimensions que sd
  width: number; height: number;
  /** distance signée en pixels (>0 dans le masque), Float32 ou Int16 (échelle 1/16 px) */
  sd: Float32Array | Int16Array;
  sdScale?: number;        // 1 pour Float32, 16 pour Int16
}
export interface Grid { nx: number; ny: number; nz: number; ox: number; oy: number; oz: number; h: number }

export function quantizeSD(sd: Float32Array): Int16Array {
  const o = new Int16Array(sd.length);
  for (let i = 0; i < sd.length; i++) { const v = Math.round(sd[i] * 16); o[i] = v > 32000 ? 32000 : v < -32000 ? -32000 : v; }
  return o;
}

export interface FieldOptions {
  /** nombre de vues autorisées à contredire un voxel (robustesse aux masques fautifs) */
  tolerance?: number;
  /** sortie anticipée : valeur (mm) en dessous de laquelle le voxel est « loin dehors » */
  far?: number;
  /** vues à ignorer pour un voxel hors image (true = ignorer) */
  skipOutside?: boolean;
  onProgress?: (frac: number) => void;
  /** appelé régulièrement ; retourner true pour annuler */
  cancelled?: () => boolean;
}

/**
 * Champ de distance signé (mm) de l'enveloppe visuelle : pour chaque voxel, (tolérance+1)-ième plus petite valeur
 * de (distance signée au masque × profondeur / focale) sur les vues ; borné par le plan z = 0 de la planche.
 * Positif = dedans. L'intersection des silhouettes = min sur les vues.
 */
export function computeHullField(views: HullView[], g: Grid, opt: FieldOptions = {}): Float32Array {
  const { nx, ny, nz } = g;
  const field = new Float32Array(nx * ny * nz);
  const tol = Math.max(0, Math.min(3, opt.tolerance ?? 0));
  const far = opt.far ?? 3 * g.h;
  const nv = views.length;
  const P = views.map((v) => projectionMatrix(v.K, v.pose));
  const R3 = views.map((v) => [v.pose.R[6], v.pose.R[7], v.pose.R[8], v.pose.t[2]]);
  const kth = new Float64Array(tol + 1);
  const BIG = 1e9;
  // ordre des vues : alterner (espacer) pour maximiser les sorties anticipées
  const order = Array.from({ length: nv }, (_, i) => i);
  const stride = Math.max(1, Math.round(nv * 0.382));
  const used = new Uint8Array(nv); const ord: number[] = [];
  let cur = 0;
  while (ord.length < nv) { while (used[cur % nv]) cur++; ord.push(cur % nv); used[cur % nv] = 1; cur += stride; }
  void order;
  const skipOut = opt.skipOutside ?? true;
  let idx = 0;
  for (let k = 0; k < nz; k++) {
    if (opt.cancelled?.()) throw new Error('annulé');
    const z = g.oz + k * g.h;
    for (let j = 0; j < ny; j++) {
      const y = g.oy + j * g.h;
      for (let i = 0; i < nx; i++, idx++) {
        const x = g.ox + i * g.h;
        kth.fill(BIG);
        let nUsed = 0;
        for (let q = 0; q < nv; q++) {
          const vi = ord[q];
          const p = P[vi], v = views[vi];
          const zc = R3[vi][0] * x + R3[vi][1] * y + R3[vi][2] * z + R3[vi][3];
          if (zc < 5) continue;
          const iz = 1 / zc;
          const u = (p[0] * x + p[1] * y + p[2] * z + p[3]) * iz, vv = (p[4] * x + p[5] * y + p[6] * z + p[7]) * iz;
          let s: number;
          if (u < 0 || vv < 0 || u > v.width - 1.001 || vv > v.height - 1.001) {
            if (skipOut) continue;
            s = -50;
          } else {
            const x0 = u | 0, y0 = vv | 0, fx = u - x0, fy = vv - y0, o = y0 * v.width + x0, d = v.sd;
            s = ((d[o] * (1 - fx) + d[o + 1] * fx) * (1 - fy) + (d[o + v.width] * (1 - fx) + d[o + v.width + 1] * fx) * fy) / (v.sdScale ?? 1);
          }
          const val = (s * zc) / v.K.fx;
          nUsed++;
          // insertion dans les (tol+1) plus petites valeurs
          if (val < kth[tol]) {
            let m = tol;
            while (m > 0 && kth[m - 1] > val) { kth[m] = kth[m - 1]; m--; }
            kth[m] = val;
            if (kth[tol] < -far) break;
          }
        }
        let f = nUsed > tol ? kth[tol] : BIG;
        if (f === BIG) f = -far; // aucune information : exclu
        if (z < f) f = z; // plan de la planche
        field[idx] = f;
      }
    }
    opt.onProgress?.((k + 1) / nz);
  }
  return field;
}

/** Boîte englobante (mm) des voxels « dedans » d'un champ grossier. */
export function occupiedBounds(field: Float32Array, g: Grid): { min: [number, number, number]; max: [number, number, number]; count: number } | null {
  let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity, c = 0;
  let idx = 0;
  for (let k = 0; k < g.nz; k++) for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++, idx++) {
    if (field[idx] > 0) {
      c++;
      const x = g.ox + i * g.h, y = g.oy + j * g.h, z = g.oz + k * g.h;
      if (x < mnx) mnx = x; if (x > mxx) mxx = x; if (y < mny) mny = y; if (y > mxy) mxy = y; if (z < mnz) mnz = z; if (z > mxz) mxz = z;
    }
  }
  if (!c) return null;
  return { min: [mnx, mny, mnz], max: [mxx, mxy, mxz], count: c };
}
