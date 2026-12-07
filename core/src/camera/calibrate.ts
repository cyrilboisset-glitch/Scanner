import { levenbergMarquardt } from '../math/lm';
import { rodrigues, rodriguesInv, mat3Inv, mat3Mul } from '../math/linalg';
import { findHomography, poseFromPlanarHomography } from './homography';
import { Intrinsics, Pose, projectCam } from './model';

export interface CalibView { board: Float64Array; image: Float64Array }
export interface CalibOptions {
  fixAspect?: boolean;          // fy = fx (défaut : oui)
  fixPrincipalPoint?: boolean;  // cx, cy au centre (défaut : non)
  tangential?: boolean;         // p1, p2 (défaut : non)
  k3?: boolean;                 // défaut : non
  huber?: number;
  initialFocal?: number;
}
export interface CalibrationResult {
  K: Intrinsics;
  rms: number;                       // RMS de reprojection (px)
  perView: { rms: number; n: number; kept: boolean }[];
  poses: Pose[];
  usedViews: number;
  /** diagnostics lisibles en français */
  warnings: string[];
}

/** Focale initiale par contrainte de Zhang avec pixels carrés et point principal au centre. */
export function zhangFocal(views: CalibView[], w: number, h: number): number | null {
  let sab = 0, saa = 0;
  for (const v of views) {
    const src = v.board, dst = new Float64Array(v.image.length);
    for (let i = 0; i < dst.length; i += 2) { dst[i] = v.image[i] - w / 2; dst[i + 1] = v.image[i + 1] - h / 2; }
    const H = findHomography(src, dst);
    if (!H) continue;
    const h1 = [H[0], H[3], H[6]], h2 = [H[1], H[4], H[7]];
    const eqs: [number, number][] = [
      [h1[0] * h2[0] + h1[1] * h2[1], h1[2] * h2[2]],
      [h1[0] * h1[0] + h1[1] * h1[1] - h2[0] * h2[0] - h2[1] * h2[1], h1[2] * h1[2] - h2[2] * h2[2]],
    ];
    for (const [a, b] of eqs) { const n = Math.hypot(a, b) || 1; sab += (a / n) * (b / n); saa += (a / n) * (a / n); }
  }
  if (saa < 1e-12) return null;
  const s = -sab / saa; // 1/f²
  if (!(s > 1e-9)) return null;
  return 1 / Math.sqrt(s);
}

export function calibrateCamera(viewsIn: CalibView[], width: number, height: number, opts: CalibOptions = {}): CalibrationResult | null {
  const fixAspect = opts.fixAspect ?? true;
  const warnings: string[] = [];
  let views = viewsIn.filter((v) => v.board.length >= 16);
  if (views.length < 3) return null;
  const maxDim = Math.max(width, height);
  let f0 = opts.initialFocal ?? zhangFocal(views, width, height) ?? 0.85 * maxDim;
  if (!(f0 > 0.3 * maxDim && f0 < 4 * maxDim)) { warnings.push('Focale initiale douteuse : repli sur une valeur nominale.'); f0 = 0.85 * maxDim; }

  const run = (vs: CalibView[], init?: { x: Float64Array }) => {
    const nV = vs.length;
    const free = {
      aspect: !fixAspect, pp: !(opts.fixPrincipalPoint ?? false), tang: !!opts.tangential, k3: !!opts.k3,
    };
    // paramètres intrinsèques : [f, (fy), (cx, cy), k1, k2, (p1, p2), (k3)]
    const nIntr = 1 + (free.aspect ? 1 : 0) + (free.pp ? 2 : 0) + 2 + (free.tang ? 2 : 0) + (free.k3 ? 1 : 0);
    const toK = (x: Float64Array): Intrinsics => {
      let i = 0;
      const fx = x[i++];
      const fy = free.aspect ? x[i++] : fx;
      const cx = free.pp ? x[i++] : width / 2, cy = free.pp ? x[i++] : height / 2;
      const k1 = x[i++], k2 = x[i++];
      const p1 = free.tang ? x[i++] : 0, p2 = free.tang ? x[i++] : 0;
      const k3 = free.k3 ? x[i++] : 0;
      return { width, height, fx, fy, cx, cy, k1, k2, p1, p2, k3 };
    };
    let x0: Float64Array;
    if (init) x0 = init.x;
    else {
      const K0: Intrinsics = { width, height, fx: f0, fy: f0, cx: width / 2, cy: height / 2, k1: 0, k2: 0, p1: 0, p2: 0, k3: 0 };
      const Kinv = mat3Inv([f0, 0, width / 2, 0, f0, height / 2, 0, 0, 1])!;
      const head: number[] = [f0];
      if (free.aspect) head.push(f0);
      if (free.pp) head.push(width / 2, height / 2);
      head.push(0, 0);
      if (free.tang) head.push(0, 0);
      if (free.k3) head.push(0);
      const body: number[] = [];
      for (const v of vs) {
        const H = findHomography(v.board, v.image)!;
        const Hn = mat3Mul(Kinv, H);
        const p = poseFromPlanarHomography(Hn) ?? { R: new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]), t: [0, 0, 5 * f0 / 10] as [number, number, number] };
        body.push(...rodriguesInv(p.R), ...p.t);
      }
      x0 = Float64Array.from([...head, ...body]);
      void K0;
    }
    const residual = (x: Float64Array) => {
      const K = toK(x);
      let total = 0;
      for (const v of vs) total += v.board.length;
      const out = new Float64Array(total);
      let k = 0;
      for (let vi = 0; vi < nV; vi++) {
        const o = nIntr + 6 * vi;
        const R = rodrigues([x[o], x[o + 1], x[o + 2]]);
        const b = vs[vi].board, im = vs[vi].image;
        for (let i = 0; i < b.length; i += 2) {
          const X = b[i], Y = b[i + 1];
          const [u, v2] = projectCam(K, [R[0] * X + R[1] * Y + x[o + 3], R[3] * X + R[4] * Y + x[o + 4], R[6] * X + R[7] * Y + x[o + 5]]);
          out[k++] = u - im[i]; out[k++] = v2 - im[i + 1];
        }
      }
      return out;
    };
    const scale = new Float64Array(x0.length);
    for (let i = 0; i < x0.length; i++) scale[i] = i < nIntr ? (i === 0 || (free.aspect && i === 1) ? 1 : (free.pp && i < 4 ? 1 : 1e-3)) : (((i - nIntr) % 6) < 3 ? 1e-3 : 0.1);
    const res = levenbergMarquardt(residual, x0, { maxIter: 80, huber: opts.huber ?? 1.5, scale, tol: 1e-12 });
    return { res, toK, nIntr, residual };
  };

  let out = run(views);
  // rejet des vues aberrantes
  const perViewRms = (r: ReturnType<typeof run>, vs: CalibView[]) => {
    const e = r.residual(r.res.x);
    const out: number[] = [];
    let k = 0;
    for (const v of vs) { let s = 0; const n = v.board.length / 2; for (let i = 0; i < n; i++) { s += e[k] * e[k] + e[k + 1] * e[k + 1]; k += 2; } out.push(Math.sqrt(s / n)); }
    return out;
  };
  let pv = perViewRms(out, views);
  const med = [...pv].sort((a, b) => a - b)[pv.length >> 1];
  const keep = pv.map((r) => r < Math.max(3 * med, 1.5));
  const keptViews = views.filter((_, i) => keep[i]);
  const flags = views.map((_, i) => keep[i]);
  if (keptViews.length < views.length && keptViews.length >= 3) {
    warnings.push(`${views.length - keptViews.length} vue(s) écartée(s) (erreur trop élevée).`);
    out = run(keptViews);
    views = keptViews;
    pv = perViewRms(out, views);
  }
  const K = out.toK(out.res.x);
  const poses: Pose[] = [];
  for (let i = 0; i < views.length; i++) {
    const o = out.nIntr + 6 * i, x = out.res.x;
    poses.push({ R: rodrigues([x[o], x[o + 1], x[o + 2]]), t: [x[o + 3], x[o + 4], x[o + 5]] });
  }
  let ss = 0, nn = 0;
  const e = out.residual(out.res.x);
  for (let i = 0; i < e.length; i += 2) { ss += e[i] * e[i] + e[i + 1] * e[i + 1]; nn++; }
  const rms = Math.sqrt(ss / Math.max(1, nn));
  if (rms > 1.0) warnings.push('Erreur de reprojection élevée (> 1 px) : planche non plane, image floue ou mouvement.');
  if (Math.abs(K.cx - width / 2) > 0.06 * width || Math.abs(K.cy - height / 2) > 0.06 * height) warnings.push('Point principal très décentré : calibration peu fiable (vues insuffisamment variées ?).');
  if (K.fx < 0.3 * maxDim || K.fx > 4 * maxDim) warnings.push('Focale hors plage plausible.');
  const perView = flags.map(() => ({ rms: 0, n: 0, kept: false }));
  let j = 0;
  flags.forEach((k, i) => { perView[i] = { rms: k ? pv[j] : NaN, n: viewsIn[i]?.board.length / 2 || 0, kept: k }; if (k) j++; });
  return { K, rms, perView, poses, usedViews: views.length, warnings };
}

/** Couverture de calibration : cases 4×3 de l'image touchées par des coins, et inclinaisons des vues. */
export function calibrationCoverage(views: CalibView[], width: number, height: number, poses?: Pose[]) {
  const gx = 4, gy = 3;
  const hit = new Uint8Array(gx * gy);
  for (const v of views) for (let i = 0; i < v.image.length; i += 2) {
    const cx = Math.min(gx - 1, Math.max(0, Math.floor((v.image[i] / width) * gx)));
    const cy = Math.min(gy - 1, Math.max(0, Math.floor((v.image[i + 1] / height) * gy)));
    hit[cy * gx + cx] = 1;
  }
  const tilts = (poses ?? []).map((p) => (Math.acos(Math.min(1, Math.abs(p.R[8]))) * 180) / Math.PI);
  return { cells: hit, fraction: hit.reduce((a, b) => a + b, 0) / hit.length, tilts };
}
