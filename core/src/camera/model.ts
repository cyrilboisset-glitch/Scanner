import { Mat3, Vec3, mat3MulVec, mat3T, rodrigues, rodriguesInv } from '../math/linalg';

/** Caméra sténopé + distorsion de Brown–Conrady (convention OpenCV : x droite, y bas, z devant). */
export interface Intrinsics {
  width: number; height: number;
  fx: number; fy: number; cx: number; cy: number;
  k1: number; k2: number; p1: number; p2: number; k3: number;
}
/** X_cam = R · X_planche + t */
export interface Pose { R: Mat3; t: Vec3 }

export function makeIntrinsics(width: number, height: number, f: number): Intrinsics {
  return { width, height, fx: f, fy: f, cx: width / 2, cy: height / 2, k1: 0, k2: 0, p1: 0, p2: 0, k3: 0 };
}

export function distortNormalized(K: Intrinsics, x: number, y: number): [number, number] {
  const r2 = x * x + y * y;
  const rad = 1 + K.k1 * r2 + K.k2 * r2 * r2 + K.k3 * r2 * r2 * r2;
  return [
    x * rad + 2 * K.p1 * x * y + K.p2 * (r2 + 2 * x * x),
    y * rad + K.p1 * (r2 + 2 * y * y) + 2 * K.p2 * x * y,
  ];
}

/** Point caméra → pixel (avec distorsion). */
export function projectCam(K: Intrinsics, X: ArrayLike<number>): [number, number] {
  const iz = 1 / X[2];
  const [xd, yd] = distortNormalized(K, X[0] * iz, X[1] * iz);
  return [K.fx * xd + K.cx, K.fy * yd + K.cy];
}

export function transformPoint(pose: Pose, P: ArrayLike<number>): Vec3 {
  const v = mat3MulVec(pose.R, P);
  return [v[0] + pose.t[0], v[1] + pose.t[1], v[2] + pose.t[2]];
}

export function projectPoint(K: Intrinsics, pose: Pose, P: ArrayLike<number>): [number, number] {
  return projectCam(K, transformPoint(pose, P));
}

/** Pixel (distordu) → coordonnées normalisées non distordues. */
export function undistortPixel(K: Intrinsics, u: number, v: number): [number, number] {
  const xd = (u - K.cx) / K.fx, yd = (v - K.cy) / K.fy;
  if (K.k1 === 0 && K.k2 === 0 && K.p1 === 0 && K.p2 === 0 && K.k3 === 0) return [xd, yd];
  let x = xd, y = yd;
  for (let i = 0; i < 12; i++) {
    const r2 = x * x + y * y;
    const rad = 1 + K.k1 * r2 + K.k2 * r2 * r2 + K.k3 * r2 * r2 * r2;
    const dx = 2 * K.p1 * x * y + K.p2 * (r2 + 2 * x * x);
    const dy = K.p1 * (r2 + 2 * y * y) + 2 * K.p2 * x * y;
    const nx = (xd - dx) / rad, ny = (yd - dy) / rad;
    if (Math.abs(nx - x) + Math.abs(ny - y) < 1e-12) { x = nx; y = ny; break; }
    x = nx; y = ny;
  }
  return [x, y];
}

export const hasDistortion = (K: Intrinsics) => K.k1 !== 0 || K.k2 !== 0 || K.p1 !== 0 || K.p2 !== 0 || K.k3 !== 0;

/** Centre optique dans le repère de la planche : C = -Rᵀ t */
export function cameraCenter(pose: Pose): Vec3 {
  const Rt = mat3T(pose.R);
  const c = mat3MulVec(Rt, pose.t);
  return [-c[0], -c[1], -c[2]];
}

export function poseFromRvecT(rvec: ArrayLike<number>, t: ArrayLike<number>): Pose {
  return { R: rodrigues(rvec), t: [t[0], t[1], t[2]] };
}
export const poseToRvec = (p: Pose) => rodriguesInv(p.R);

/** Matrice de projection 3x4 (ligne) pour un modèle sans distorsion : K [R|t]. */
export function projectionMatrix(K: Intrinsics, pose: Pose): Float64Array {
  const P = new Float64Array(12);
  const R = pose.R, t = pose.t;
  for (let j = 0; j < 3; j++) {
    P[j] = K.fx * R[j] + K.cx * R[6 + j];
    P[4 + j] = K.fy * R[3 + j] + K.cy * R[6 + j];
    P[8 + j] = R[6 + j];
  }
  P[3] = K.fx * t[0] + K.cx * t[2];
  P[7] = K.fy * t[1] + K.cy * t[2];
  P[11] = t[2];
  return P;
}

/** Intrinsèques ramenées à une autre échelle d'image (s = largeur_nouvelle / largeur_ancienne). */
export function scaleIntrinsics(K: Intrinsics, s: number): Intrinsics {
  return { ...K, width: Math.round(K.width * s), height: Math.round(K.height * s), fx: K.fx * s, fy: K.fy * s,
    cx: (K.cx + 0.5) * s - 0.5, cy: (K.cy + 0.5) * s - 0.5 };
}

/** Clé de stockage d'une calibration : résolution + mode. */
export type CaptureMode = 'photo' | 'video';
export const calibrationKey = (w: number, h: number, mode: CaptureMode) => `${Math.max(w, h)}x${Math.min(w, h)}-${mode}`;
