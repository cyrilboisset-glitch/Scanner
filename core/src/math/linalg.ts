/** Algèbre linéaire dense minimale (Float64Array, stockage ligne). Aucun DOM. */

export type Vec3 = [number, number, number];
export type Mat3 = Float64Array; // 9 éléments, ligne par ligne

export function solveSPD(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  // Cholesky ; A est écrasée (copie faite par l'appelant si besoin)
  const L = new Float64Array(A);
  for (let j = 0; j < n; j++) {
    let s = L[j * n + j];
    for (let k = 0; k < j; k++) s -= L[j * n + k] * L[j * n + k];
    if (!(s > 1e-300)) return null;
    const d = Math.sqrt(s);
    L[j * n + j] = d;
    for (let i = j + 1; i < n; i++) {
      let t = L[i * n + j];
      for (let k = 0; k < j; k++) t -= L[i * n + k] * L[j * n + k];
      L[i * n + j] = t / d;
    }
  }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let t = b[i];
    for (let k = 0; k < i; k++) t -= L[i * n + k] * y[k];
    y[i] = t / L[i * n + i];
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let t = y[i];
    for (let k = i + 1; k < n; k++) t -= L[k * n + i] * x[k];
    x[i] = t / L[i * n + i];
  }
  return x;
}

/** Élimination de Gauss avec pivot partiel. Retourne null si singulière. */
export function solveLinear(A0: Float64Array, b0: Float64Array, n: number): Float64Array | null {
  const A = new Float64Array(A0);
  const b = new Float64Array(b0);
  for (let c = 0; c < n; c++) {
    let p = c, m = Math.abs(A[c * n + c]);
    for (let r = c + 1; r < n; r++) { const v = Math.abs(A[r * n + c]); if (v > m) { m = v; p = r; } }
    if (m < 1e-300) return null;
    if (p !== c) {
      for (let k = 0; k < n; k++) { const t = A[c * n + k]; A[c * n + k] = A[p * n + k]; A[p * n + k] = t; }
      const t = b[c]; b[c] = b[p]; b[p] = t;
    }
    for (let r = c + 1; r < n; r++) {
      const f = A[r * n + c] / A[c * n + c];
      if (f === 0) continue;
      for (let k = c; k < n; k++) A[r * n + k] -= f * A[c * n + k];
      b[r] -= f * b[c];
    }
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let t = b[i];
    for (let k = i + 1; k < n; k++) t -= A[i * n + k] * x[k];
    x[i] = t / A[i * n + i];
  }
  return x;
}

/** Décomposition propre d'une matrice symétrique (Jacobi cyclique). Valeurs croissantes. */
export function eigenSym(A0: Float64Array, n: number): { values: Float64Array; vectors: Float64Array } {
  const A = new Float64Array(A0);
  const V = new Float64Array(n * n);
  for (let i = 0; i < n; i++) V[i * n + i] = 1;
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += A[i * n + j] * A[i * n + j];
    if (off < 1e-30) break;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = A[p * n + q];
        if (Math.abs(apq) < 1e-300) continue;
        const theta = (A[q * n + q] - A[p * n + p]) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = A[k * n + p], akq = A[k * n + q];
          A[k * n + p] = c * akp - s * akq;
          A[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = A[p * n + k], aqk = A[q * n + k];
          A[p * n + k] = c * apk - s * aqk;
          A[q * n + k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = V[k * n + p], vkq = V[k * n + q];
          V[k * n + p] = c * vkp - s * vkq;
          V[k * n + q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => A[a * n + a] - A[b * n + b]);
  const values = new Float64Array(n);
  const vectors = new Float64Array(n * n); // colonne k = k-ième vecteur propre (stocké ligne k)
  idx.forEach((src, k) => {
    values[k] = A[src * n + src];
    for (let r = 0; r < n; r++) vectors[k * n + r] = V[r * n + src];
  });
  return { values, vectors }; // vectors[k*n + r] : composante r du k-ième vecteur propre
}

// ---------- 3x3 / vecteurs ----------
export const mat3Identity = (): Mat3 => new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
export function mat3Mul(a: ArrayLike<number>, b: ArrayLike<number>): Mat3 {
  const o = new Float64Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
    o[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return o;
}
export const mat3T = (a: ArrayLike<number>): Mat3 =>
  new Float64Array([a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]]);
export function mat3MulVec(a: ArrayLike<number>, v: ArrayLike<number>): Vec3 {
  return [a[0] * v[0] + a[1] * v[1] + a[2] * v[2], a[3] * v[0] + a[4] * v[1] + a[5] * v[2], a[6] * v[0] + a[7] * v[1] + a[8] * v[2]];
}
export function mat3Det(a: ArrayLike<number>): number {
  return a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6]);
}
export function mat3Inv(a: ArrayLike<number>): Mat3 | null {
  const d = mat3Det(a);
  if (Math.abs(d) < 1e-300) return null;
  const i = 1 / d;
  return new Float64Array([
    (a[4] * a[8] - a[5] * a[7]) * i, (a[2] * a[7] - a[1] * a[8]) * i, (a[1] * a[5] - a[2] * a[4]) * i,
    (a[5] * a[6] - a[3] * a[8]) * i, (a[0] * a[8] - a[2] * a[6]) * i, (a[2] * a[3] - a[0] * a[5]) * i,
    (a[3] * a[7] - a[4] * a[6]) * i, (a[1] * a[6] - a[0] * a[7]) * i, (a[0] * a[4] - a[1] * a[3]) * i,
  ]);
}
export const v3sub = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const v3add = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const v3scale = (a: ArrayLike<number>, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const v3dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const v3cross = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const v3len = (a: ArrayLike<number>) => Math.hypot(a[0], a[1], a[2]);
export function v3norm(a: ArrayLike<number>): Vec3 { const l = v3len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }

/** Vecteur de rotation (Rodrigues) → matrice. */
export function rodrigues(r: ArrayLike<number>): Mat3 {
  const th = Math.hypot(r[0], r[1], r[2]);
  if (th < 1e-12) return mat3Identity();
  const x = r[0] / th, y = r[1] / th, z = r[2] / th;
  const c = Math.cos(th), s = Math.sin(th), C = 1 - c;
  return new Float64Array([
    c + x * x * C, x * y * C - z * s, x * z * C + y * s,
    y * x * C + z * s, c + y * y * C, y * z * C - x * s,
    z * x * C - y * s, z * y * C + x * s, c + z * z * C,
  ]);
}
/** Matrice de rotation → vecteur de rotation. */
export function rodriguesInv(R: ArrayLike<number>): Vec3 {
  const tr = R[0] + R[4] + R[8];
  const cosT = Math.max(-1, Math.min(1, (tr - 1) / 2));
  const th = Math.acos(cosT);
  if (th < 1e-9) return [0, 0, 0];
  if (Math.PI - th < 1e-5) {
    // proche de π : axe via (R+I)/2
    const xx = Math.sqrt(Math.max(0, (R[0] + 1) / 2)), yy = Math.sqrt(Math.max(0, (R[4] + 1) / 2)), zz = Math.sqrt(Math.max(0, (R[8] + 1) / 2));
    let x = xx, y = yy, z = zz;
    if (xx >= yy && xx >= zz) { y = (R[1] + R[3]) / (4 * xx || 1); z = (R[2] + R[6]) / (4 * xx || 1); }
    else if (yy >= zz) { x = (R[1] + R[3]) / (4 * yy || 1); z = (R[5] + R[7]) / (4 * yy || 1); }
    else { x = (R[2] + R[6]) / (4 * zz || 1); y = (R[5] + R[7]) / (4 * zz || 1); }
    const n = Math.hypot(x, y, z) || 1;
    return [x / n * th, y / n * th, z / n * th];
  }
  const k = th / (2 * Math.sin(th));
  return [(R[7] - R[5]) * k, (R[2] - R[6]) * k, (R[3] - R[1]) * k];
}
/** Projette sur SO(3) (polaire via SVD de Jacobi). */
export function orthonormalize(M: ArrayLike<number>): Mat3 {
  // R = M (MᵀM)^(-1/2)
  const Mt = mat3T(M);
  const S = mat3Mul(Mt, M);
  const { values, vectors } = eigenSym(S, 3);
  const inv = new Float64Array(9);
  for (let k = 0; k < 3; k++) {
    const s = 1 / Math.sqrt(Math.max(values[k], 1e-18));
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) inv[i * 3 + j] += s * vectors[k * 3 + i] * vectors[k * 3 + j];
  }
  const R = mat3Mul(M, inv);
  if (mat3Det(R) < 0) for (let i = 0; i < 9; i++) R[i] = -R[i];
  return R;
}
