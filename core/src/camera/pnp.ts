import { levenbergMarquardt } from '../math/lm';
import { rodrigues, rodriguesInv } from '../math/linalg';
import { findHomography, poseFromPlanarHomography } from './homography';
import { Intrinsics, Pose, projectCam, undistortPixel } from './model';

export interface PlanarCorrespondences {
  /** points de la planche (mm), [X0,Y0,X1,Y1,…] avec Z = 0 */
  board: Float64Array;
  /** points image en pixels, [u0,v0,…] */
  image: Float64Array;
  /** indice de groupe (repère) de chaque point, pour le rejet par repère */
  group?: Int32Array;
}
export interface PoseResult {
  pose: Pose;
  rms: number;            // erreur de reprojection RMS (px) sur les points retenus
  maxErr: number;         // erreur max (px)
  inliers: number;        // nombre de points retenus
  total: number;
  inlierMask: Uint8Array; // 1 = retenu
}

function residuals(K: Intrinsics, c: PlanarCorrespondences, x: Float64Array, mask: Uint8Array | null): Float64Array {
  const R = rodrigues([x[0], x[1], x[2]]);
  const n = c.board.length / 2;
  let cnt = n;
  if (mask) { cnt = 0; for (let i = 0; i < n; i++) if (mask[i]) cnt++; }
  const out = new Float64Array(2 * cnt);
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (mask && !mask[i]) continue;
    const X = c.board[2 * i], Y = c.board[2 * i + 1];
    const px = R[0] * X + R[1] * Y + x[3], py = R[3] * X + R[4] * Y + x[4], pz = R[6] * X + R[7] * Y + x[5];
    const [u, v] = projectCam(K, [px, py, pz]);
    out[k++] = u - c.image[2 * i];
    out[k++] = v - c.image[2 * i + 1];
  }
  return out;
}

/** Estimation de pose d'une planche plane (PnP planaire : DLT + LM robuste + rejet itératif par repère). */
export function solvePlanarPose(K: Intrinsics, c: PlanarCorrespondences, opts: { huber?: number; maxReject?: number } = {}): PoseResult | null {
  const n = c.board.length / 2;
  if (n < 4) return null;
  const norm = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) { const [x, y] = undistortPixel(K, c.image[2 * i], c.image[2 * i + 1]); norm[2 * i] = x; norm[2 * i + 1] = y; }
  const H = findHomography(c.board, norm);
  if (!H) return null;
  const p0 = poseFromPlanarHomography(H);
  if (!p0) return null;
  let x: Float64Array = new Float64Array([...rodriguesInv(p0.R), ...p0.t]);
  const mask = new Uint8Array(n).fill(1);
  const huber = opts.huber ?? 1.5;
  const maxReject = opts.maxReject ?? 3;
  for (let round = 0; round <= maxReject; round++) {
    const res = levenbergMarquardt((p) => residuals(K, c, p, mask), x, { huber, maxIter: 40, scale: [1e-3, 1e-3, 1e-3, 0.1, 0.1, 0.1] });
    x = res.x;
    // erreurs par point (ou par groupe)
    const all = residuals(K, c, x, null);
    const err = new Float64Array(n);
    for (let i = 0; i < n; i++) err[i] = Math.hypot(all[2 * i], all[2 * i + 1]);
    if (round === maxReject) break;
    // rejet par groupe : RMS du groupe
    const groups = c.group ?? Int32Array.from({ length: n }, (_, i) => i);
    const gs = new Map<number, { s: number; n: number; idx: number[] }>();
    for (let i = 0; i < n; i++) {
      if (!mask[i]) continue;
      const g = gs.get(groups[i]) ?? { s: 0, n: 0, idx: [] };
      g.s += err[i] * err[i]; g.n++; g.idx.push(i); gs.set(groups[i], g);
    }
    const rmsList = [...gs.values()].map((g) => Math.sqrt(g.s / g.n)).sort((a, b) => a - b);
    if (rmsList.length <= 2) break;
    const med = rmsList[rmsList.length >> 1];
    const thr = Math.max(3 * med, 2.5);
    let worst: { s: number; n: number; idx: number[] } | null = null, worstRms = 0;
    for (const g of gs.values()) { const r = Math.sqrt(g.s / g.n); if (r > thr && r > worstRms) { worstRms = r; worst = g; } }
    if (!worst) break;
    for (const i of worst.idx) mask[i] = 0;
    let left = 0; for (let i = 0; i < n; i++) left += mask[i];
    if (left < 4) { for (const i of worst.idx) mask[i] = 1; break; }
  }
  const all = residuals(K, c, x, null);
  let ss = 0, cnt = 0, mx = 0;
  for (let i = 0; i < n; i++) if (mask[i]) { const e = Math.hypot(all[2 * i], all[2 * i + 1]); ss += e * e; cnt++; if (e > mx) mx = e; }
  const pose: Pose = { R: rodrigues([x[0], x[1], x[2]]), t: [x[3], x[4], x[5]] };
  if (pose.t[2] <= 0) return null;
  return { pose, rms: Math.sqrt(ss / Math.max(1, cnt)), maxErr: mx, inliers: cnt, total: n, inlierMask: mask };
}
