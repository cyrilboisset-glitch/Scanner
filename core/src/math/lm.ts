import { solveSPD } from './linalg';

export interface LMOptions {
  maxIter?: number;
  /** pas de différence finie relatif */
  eps?: number;
  /** perte robuste de Huber (en unités du résidu) ; 0 = moindres carrés */
  huber?: number;
  lambda0?: number;
  tol?: number;
  /** jacobien analytique optionnel (n_res × n_par, ligne par ligne) */
  jacobian?: (x: Float64Array) => Float64Array;
  /** échelle des paramètres pour le pas de différence finie */
  scale?: ArrayLike<number>;
}
export interface LMResult { x: Float64Array; cost: number; iterations: number; rms: number; converged: boolean }

/** Levenberg–Marquardt générique avec jacobien numérique (différences centrées) et IRLS de Huber. */
export function levenbergMarquardt(
  residual: (x: Float64Array) => Float64Array,
  x0: ArrayLike<number>,
  opt: LMOptions = {},
): LMResult {
  const n = x0.length;
  const maxIter = opt.maxIter ?? 60;
  const eps = opt.eps ?? 1e-6;
  const huber = opt.huber ?? 0;
  let x = Float64Array.from(x0);
  let r = residual(x);
  const m = r.length;
  const weights = (res: Float64Array) => {
    const w = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      const a = Math.abs(res[i]);
      w[i] = huber > 0 && a > huber ? Math.sqrt(huber / a) : 1;
    }
    return w;
  };
  const costOf = (res: Float64Array, w: Float64Array) => {
    let c = 0;
    for (let i = 0; i < m; i++) { const v = res[i] * w[i]; c += v * v; }
    return 0.5 * c;
  };
  let w = weights(r);
  let cost = costOf(r, w);
  let lambda = opt.lambda0 ?? 1e-3;
  let iter = 0, converged = false;
  const tol = opt.tol ?? 1e-10;
  for (; iter < maxIter; iter++) {
    // jacobien
    let J: Float64Array;
    if (opt.jacobian) J = opt.jacobian(x);
    else {
      J = new Float64Array(m * n);
      for (let j = 0; j < n; j++) {
        const h = eps * (opt.scale ? opt.scale[j] : 1) * Math.max(1, Math.abs(x[j]) * (opt.scale ? 0 : 1));
        const xp = Float64Array.from(x); xp[j] += h;
        const xm = Float64Array.from(x); xm[j] -= h;
        const rp = residual(xp), rm = residual(xm);
        const inv = 1 / (2 * h);
        for (let i = 0; i < m; i++) J[i * n + j] = (rp[i] - rm[i]) * inv;
      }
    }
    const H = new Float64Array(n * n);
    const g = new Float64Array(n);
    for (let i = 0; i < m; i++) {
      const wi = w[i] * w[i];
      const ri = r[i];
      const row = i * n;
      for (let a = 0; a < n; a++) {
        const ja = J[row + a];
        if (ja === 0) continue;
        g[a] += wi * ja * ri;
        for (let b = a; b < n; b++) H[a * n + b] += wi * ja * J[row + b];
      }
    }
    for (let a = 0; a < n; a++) for (let b = 0; b < a; b++) H[a * n + b] = H[b * n + a];
    let improved = false;
    for (let tries = 0; tries < 12; tries++) {
      const A = new Float64Array(H);
      for (let a = 0; a < n; a++) A[a * n + a] += lambda * (H[a * n + a] + 1e-9);
      const rhs = new Float64Array(n);
      for (let a = 0; a < n; a++) rhs[a] = -g[a];
      const d = solveSPD(A, rhs, n);
      if (!d) { lambda *= 10; continue; }
      const xn = new Float64Array(n);
      for (let a = 0; a < n; a++) xn[a] = x[a] + d[a];
      const rn = residual(xn);
      const wn = weights(rn);
      const cn = costOf(rn, wn);
      if (cn < cost) {
        let dn = 0, xn2 = 0;
        for (let a = 0; a < n; a++) { dn += d[a] * d[a]; xn2 += x[a] * x[a]; }
        const rel = (cost - cn) / (cost + 1e-30);
        x = xn; r = rn; w = wn; cost = cn; lambda = Math.max(lambda / 4, 1e-12);
        improved = true;
        if (rel < tol || Math.sqrt(dn) < 1e-10 * (1 + Math.sqrt(xn2))) converged = true;
        break;
      }
      lambda *= 6;
    }
    if (!improved) { converged = true; break; }
    if (converged) break;
  }
  let ss = 0;
  for (let i = 0; i < m; i++) ss += r[i] * r[i];
  return { x, cost, iterations: iter, rms: Math.sqrt(ss / Math.max(1, m)), converged };
}
