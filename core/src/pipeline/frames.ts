import type { Board } from '../aruco/board';
import { boardCorrespondences } from '../aruco/board';
import { detectMarkers, DetectedMarker } from '../aruco/detect';
import { getDictionary } from '../aruco/dictionary';
import { Intrinsics, Pose, cameraCenter } from '../camera/model';
import { solvePlanarPose } from '../camera/pnp';
import { GrayImage, RGBImage, laplacianVariance, motionBlurAnisotropy, resizeRGB, rgbToGray } from '../image/gray';

export interface FrameInfo {
  id: number;
  width: number; height: number;
  nMarkers: number;
  pose: Pose | null;
  rms: number;
  inliers: number;
  center: [number, number, number] | null;
  azimuth: number;     // degrés, 0..360, repère planche
  elevation: number;   // degrés
  sharpness: number;   // variance du laplacien (640 px)
  blurRatio: number;   // anisotropie (1 = isotrope ; <0.55 : flou directionnel probable)
  usable: boolean;
  reason?: string;
  /** erreur max de reprojection */
  maxErr: number;
}

export function analyzeFrame(gray: GrayImage, board: Board, K: Intrinsics, id = 0, detOpts?: { maxSide?: number }): { info: FrameInfo; markers: DetectedMarker[] } {
  const dict = getDictionary(board.bits);
  const markers = detectMarkers(gray, dict, { maxSide: detOpts?.maxSide ?? 1600 });
  const sharp = laplacianVariance(gray);
  const mb = motionBlurAnisotropy(gray);
  const info: FrameInfo = { id, width: gray.width, height: gray.height, nMarkers: markers.length, pose: null, rms: NaN, inliers: 0, center: null, azimuth: 0, elevation: 0, sharpness: sharp, blurRatio: mb.ratio, usable: false, maxErr: NaN };
  const c = boardCorrespondences(board, markers);
  if (c.markers < 2) { info.reason = 'repères insuffisants'; return { info, markers }; }
  const res = solvePlanarPose(K, c);
  if (!res) { info.reason = 'pose impossible'; return { info, markers }; }
  info.pose = res.pose; info.rms = res.rms; info.inliers = res.inliers / 4; info.maxErr = res.maxErr;
  const C = cameraCenter(res.pose);
  info.center = C;
  info.azimuth = ((Math.atan2(C[1], C[0]) * 180) / Math.PI + 360) % 360;
  info.elevation = (Math.atan2(C[2], Math.hypot(C[0], C[1])) * 180) / Math.PI;
  info.usable = info.inliers >= 3 && res.rms < 1.5 && C[2] > 0;
  if (!info.usable) info.reason = info.inliers < 3 ? 'moins de 3 repères' : C[2] <= 0 ? 'caméra sous le plan' : 'erreur de reprojection élevée';
  return { info, markers };
}

/** Rejette les poses incohérentes avec leurs voisines (séquence dense en temps) et adoucit les poses faibles. */
export function cleanPoseSequence(infos: FrameInfo[], opts: { maxJumpMm?: number } = {}): { rejected: number[]; smoothed: number[] } {
  const maxJump = opts.maxJumpMm ?? 12;
  const rejected: number[] = [], smoothed: number[] = [];
  const idx = infos.map((f, i) => (f.pose && f.center ? i : -1)).filter((i) => i >= 0);
  for (let a = 1; a < idx.length - 1; a++) {
    const i0 = idx[a - 1], i1 = idx[a], i2 = idx[a + 1];
    const A = infos[i0].center!, B = infos[i1].center!, Cc = infos[i2].center!;
    const mid = [(A[0] + Cc[0]) / 2, (A[1] + Cc[1]) / 2, (A[2] + Cc[2]) / 2];
    const dev = Math.hypot(B[0] - mid[0], B[1] - mid[1], B[2] - mid[2]);
    const span = Math.hypot(A[0] - Cc[0], A[1] - Cc[1], A[2] - Cc[2]);
    if (dev > Math.max(maxJump, 0.6 * span) && infos[i0].usable && infos[i2].usable) {
      infos[i1].usable = false; infos[i1].reason = 'pose incohérente avec les voisines'; rejected.push(infos[i1].id);
    }
  }
  return { rejected, smoothed };
}

export function toGrayFromRGB(rgb: Uint8Array | Uint8ClampedArray, w: number, h: number, ch: 3 | 4 = 3): GrayImage { return rgbToGray({ data: rgb, width: w, height: h, channels: ch }); }
export { resizeRGB };
export type { RGBImage };
