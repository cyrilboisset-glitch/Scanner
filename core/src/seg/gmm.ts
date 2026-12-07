/** Mélange gaussien en RGB (covariances pleines 3×3) : k-means++ + EM. */
export interface GMM { k: number; w: Float64Array; mean: Float64Array; icov: Float64Array; logNorm: Float64Array }

function rng(seed: number) { let s = seed | 0; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function inv3(c: ArrayLike<number>): { inv: number[]; det: number } {
  const [a, b, cc, d, e, f, g, h, i] = c as number[];
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + cc * C;
  const id = 1 / det;
  return { det, inv: [A * id, (cc * h - b * i) * id, (b * f - cc * e) * id, B * id, (a * i - cc * g) * id, (cc * d - a * f) * id, C * id, (b * g - a * h) * id, (a * e - b * d) * id] };
}

/** samples : tableau [r,g,b,…] (0..255). */
export function fitGMM(samples: Float32Array | Float64Array, k = 5, iters = 10, seed = 1, minVar = 16): GMM {
  const n = samples.length / 3;
  const rnd = rng(seed);
  k = Math.max(1, Math.min(k, Math.floor(n / 20) || 1));
  // k-means++
  const cent = new Float64Array(k * 3);
  const first = Math.floor(rnd() * n);
  for (let c = 0; c < 3; c++) cent[c] = samples[3 * first + c];
  const d2 = new Float64Array(n).fill(Infinity);
  for (let j = 1; j < k; j++) {
    let tot = 0;
    for (let i = 0; i < n; i++) {
      const dx = samples[3 * i] - cent[3 * (j - 1)], dy = samples[3 * i + 1] - cent[3 * (j - 1) + 1], dz = samples[3 * i + 2] - cent[3 * (j - 1) + 2];
      const d = dx * dx + dy * dy + dz * dz;
      if (d < d2[i]) d2[i] = d;
      tot += d2[i];
    }
    let r = rnd() * tot, pick = n - 1;
    for (let i = 0; i < n; i++) { r -= d2[i]; if (r <= 0) { pick = i; break; } }
    for (let c = 0; c < 3; c++) cent[3 * j + c] = samples[3 * pick + c];
  }
  const lab = new Int32Array(n);
  for (let it = 0; it < 6; it++) {
    const sum = new Float64Array(k * 3), cnt = new Float64Array(k);
    for (let i = 0; i < n; i++) {
      let best = 0, bd = Infinity;
      for (let j = 0; j < k; j++) {
        const dx = samples[3 * i] - cent[3 * j], dy = samples[3 * i + 1] - cent[3 * j + 1], dz = samples[3 * i + 2] - cent[3 * j + 2];
        const d = dx * dx + dy * dy + dz * dz;
        if (d < bd) { bd = d; best = j; }
      }
      lab[i] = best; cnt[best]++;
      sum[3 * best] += samples[3 * i]; sum[3 * best + 1] += samples[3 * i + 1]; sum[3 * best + 2] += samples[3 * i + 2];
    }
    for (let j = 0; j < k; j++) if (cnt[j]) for (let c = 0; c < 3; c++) cent[3 * j + c] = sum[3 * j + c] / cnt[j];
  }
  // initialisation EM depuis k-means
  const w = new Float64Array(k), mean = new Float64Array(k * 3), cov = new Float64Array(k * 9);
  const resp = new Float64Array(n * k);
  for (let i = 0; i < n; i++) resp[i * k + lab[i]] = 1;
  const mstep = () => {
    for (let j = 0; j < k; j++) {
      let sw = 0; const m = [0, 0, 0];
      for (let i = 0; i < n; i++) { const r = resp[i * k + j]; sw += r; m[0] += r * samples[3 * i]; m[1] += r * samples[3 * i + 1]; m[2] += r * samples[3 * i + 2]; }
      w[j] = sw / n;
      if (sw < 1e-6) { w[j] = 1e-6; continue; }
      for (let c = 0; c < 3; c++) mean[3 * j + c] = m[c] / sw;
      const cv = new Float64Array(9);
      for (let i = 0; i < n; i++) {
        const r = resp[i * k + j]; if (r < 1e-9) continue;
        const dx = samples[3 * i] - mean[3 * j], dy = samples[3 * i + 1] - mean[3 * j + 1], dz = samples[3 * i + 2] - mean[3 * j + 2];
        cv[0] += r * dx * dx; cv[1] += r * dx * dy; cv[2] += r * dx * dz; cv[4] += r * dy * dy; cv[5] += r * dy * dz; cv[8] += r * dz * dz;
      }
      cov[9 * j] = cv[0] / sw + minVar; cov[9 * j + 1] = cov[9 * j + 3] = cv[1] / sw; cov[9 * j + 2] = cov[9 * j + 6] = cv[2] / sw;
      cov[9 * j + 4] = cv[4] / sw + minVar; cov[9 * j + 5] = cov[9 * j + 7] = cv[5] / sw; cov[9 * j + 8] = cv[8] / sw + minVar;
    }
  };
  const gm = (): GMM => {
    const icov = new Float64Array(k * 9), logNorm = new Float64Array(k);
    for (let j = 0; j < k; j++) {
      const { inv, det } = inv3(cov.subarray(9 * j, 9 * j + 9));
      for (let q = 0; q < 9; q++) icov[9 * j + q] = inv[q];
      logNorm[j] = Math.log(Math.max(w[j], 1e-9)) - 0.5 * Math.log(Math.max(det, 1e-9)) - 1.5 * Math.log(2 * Math.PI);
    }
    return { k, w: Float64Array.from(w), mean: Float64Array.from(mean), icov, logNorm };
  };
  mstep();
  for (let it = 0; it < iters; it++) {
    const g = gm();
    for (let i = 0; i < n; i++) {
      let mx = -Infinity;
      const lp = new Float64Array(k);
      for (let j = 0; j < k; j++) { lp[j] = componentLog(g, j, samples[3 * i], samples[3 * i + 1], samples[3 * i + 2]); if (lp[j] > mx) mx = lp[j]; }
      let s = 0; for (let j = 0; j < k; j++) { lp[j] = Math.exp(lp[j] - mx); s += lp[j]; }
      for (let j = 0; j < k; j++) resp[i * k + j] = lp[j] / s;
    }
    mstep();
  }
  return gm();
}

export function componentLog(g: GMM, j: number, r: number, gg: number, b: number): number {
  const dx = r - g.mean[3 * j], dy = gg - g.mean[3 * j + 1], dz = b - g.mean[3 * j + 2];
  const m = g.icov, o = 9 * j;
  const q = dx * (m[o] * dx + m[o + 1] * dy + m[o + 2] * dz) + dy * (m[o + 3] * dx + m[o + 4] * dy + m[o + 5] * dz) + dz * (m[o + 6] * dx + m[o + 7] * dy + m[o + 8] * dz);
  return g.logNorm[j] - 0.5 * q;
}

/** −log p(couleur) sous le mélange. */
export function gmmNLL(g: GMM, r: number, gg: number, b: number): number {
  let mx = -Infinity;
  for (let j = 0; j < g.k; j++) { const l = componentLog(g, j, r, gg, b); if (l > mx) mx = l; }
  let s = 0;
  for (let j = 0; j < g.k; j++) s += Math.exp(componentLog(g, j, r, gg, b) - mx);
  return -(mx + Math.log(s));
}
