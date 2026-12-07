import { eigenSym, mat3Mul, mat3Inv, Mat3, orthonormalize, v3cross } from '../math/linalg';
import type { Pose } from './model';

/** Normalisation de Hartley : renvoie T (3x3) et points normalisés. */
function normalize2D(pts: ArrayLike<number>, n: number): { T: Float64Array; out: Float64Array } {
  let mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mx += pts[2 * i]; my += pts[2 * i + 1]; }
  mx /= n; my /= n;
  let d = 0;
  for (let i = 0; i < n; i++) d += Math.hypot(pts[2 * i] - mx, pts[2 * i + 1] - my);
  d /= n;
  const s = d > 1e-12 ? Math.SQRT2 / d : 1;
  const out = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) { out[2 * i] = (pts[2 * i] - mx) * s; out[2 * i + 1] = (pts[2 * i + 1] - my) * s; }
  return { T: new Float64Array([s, 0, -s * mx, 0, s, -s * my, 0, 0, 1]), out };
}

/** Homographie DLT normalisée : dst ≈ H · src (points planaires 2D, tableaux [x0,y0,x1,y1,…]). */
export function findHomography(src: ArrayLike<number>, dst: ArrayLike<number>): Mat3 | null {
  const n = src.length / 2;
  if (n < 4) return null;
  const a = normalize2D(src, n), b = normalize2D(dst, n);
  const AtA = new Float64Array(81);
  const row = new Float64Array(9);
  const acc = (r: Float64Array) => {
    for (let i = 0; i < 9; i++) { const ri = r[i]; if (ri === 0) continue; for (let j = i; j < 9; j++) AtA[i * 9 + j] += ri * r[j]; }
  };
  for (let i = 0; i < n; i++) {
    const x = a.out[2 * i], y = a.out[2 * i + 1], u = b.out[2 * i], v = b.out[2 * i + 1];
    row.fill(0); row[0] = x; row[1] = y; row[2] = 1; row[6] = -u * x; row[7] = -u * y; row[8] = -u; acc(row);
    row.fill(0); row[3] = x; row[4] = y; row[5] = 1; row[6] = -v * x; row[7] = -v * y; row[8] = -v; acc(row);
  }
  for (let i = 0; i < 9; i++) for (let j = 0; j < i; j++) AtA[i * 9 + j] = AtA[j * 9 + i];
  const { vectors } = eigenSym(AtA, 9);
  const h = new Float64Array(9);
  for (let i = 0; i < 9; i++) h[i] = vectors[i]; // plus petite valeur propre
  const Tbi = mat3Inv(b.T);
  if (!Tbi) return null;
  const H = mat3Mul(Tbi, mat3Mul(h, a.T));
  const s = H[8] !== 0 ? 1 / H[8] : 1;
  for (let i = 0; i < 9; i++) H[i] *= s;
  return H;
}

export function applyHomography(H: ArrayLike<number>, x: number, y: number): [number, number] {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

/**
 * Pose initiale d'une planche plane (z=0) à partir d'une homographie en coordonnées normalisées
 * (K = identité) : [x y 1]ᵀ ~ H [X Y 1]ᵀ.
 */
export function poseFromPlanarHomography(H: ArrayLike<number>): Pose | null {
  const h1 = [H[0], H[3], H[6]], h2 = [H[1], H[4], H[7]], h3 = [H[2], H[5], H[8]];
  const n1 = Math.hypot(h1[0], h1[1], h1[2]), n2 = Math.hypot(h2[0], h2[1], h2[2]);
  if (n1 < 1e-12 || n2 < 1e-12) return null;
  let s = 2 / (n1 + n2);
  if (h3[2] * s < 0) s = -s; // la planche doit être devant la caméra
  const r1 = [h1[0] * s, h1[1] * s, h1[2] * s], r2 = [h2[0] * s, h2[1] * s, h2[2] * s];
  const r3 = v3cross(r1, r2);
  const R = orthonormalize(new Float64Array([r1[0], r2[0], r3[0], r1[1], r2[1], r3[1], r1[2], r2[2], r3[2]]));
  return { R, t: [h3[0] * s, h3[1] * s, h3[2] * s] };
}
