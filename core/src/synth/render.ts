import type { Board } from '../aruco/board';
import { makeBoardSampler } from '../aruco/board';
import type { Intrinsics, Pose } from '../camera/model';
import { undistortPixel } from '../camera/model';
import type { TriMesh } from '../mesh/mesh';
import { boundingBox } from '../mesh/mesh';

export interface RenderScene {
  board: Board;
  mesh?: TriMesh;
  albedo?: [number, number, number];
  speckle?: number;          // amplitude de texture sur l'objet (0 = uni)
  speckleScale?: number;     // mm
  paper?: [number, number, number];
  tableColor?: [number, number, number];
  lightWorld?: [number, number, number]; // direction vers la source (repère monde)
  ambient?: number;
  worldRotZ?: number;        // θ : P_monde = Rz(θ) P_planche
  zoneTint?: [number, number, number]; // teinte de la zone libre (planche colorée) ; défaut papier
}
export interface RenderOptions {
  K: Intrinsics; pose: Pose;
  ss?: number; noise?: number; blur?: number; shadows?: boolean; gain?: number; seed?: number;
  /** flou directionnel (px) */
  motion?: [number, number];
  /** applique la distorsion de K par ré-échantillonnage */
  distort?: boolean;
}
export interface RenderResult { rgb: Uint8Array; width: number; height: number; mask: Uint8Array; depth: Float32Array }

function mulberry(seed: number) {
  let s = seed | 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash3 = (x: number, y: number, z: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
function vnoise3(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = x - xi, fy = y - yi, fz = z - zi;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), sz = fz * fz * (3 - 2 * fz);
  let r = 0;
  for (let dz = 0; dz < 2; dz++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++)
    r += hash3(xi + dx, yi + dy, zi + dz) * (dx ? sx : 1 - sx) * (dy ? sy : 1 - sy) * (dz ? sz : 1 - sz);
  return r;
}

export function render(scene: RenderScene, o: RenderOptions): RenderResult {
  const K = o.K, ss = o.ss ?? 2;
  const W = K.width * ss, H = K.height * ss;
  const fx = K.fx * ss, fy = K.fy * ss, cx = (K.cx + 0.5) * ss - 0.5, cy = (K.cy + 0.5) * ss - 0.5;
  const R = o.pose.R, t = o.pose.t;
  const C = [-(R[0] * t[0] + R[3] * t[1] + R[6] * t[2]), -(R[1] * t[0] + R[4] * t[1] + R[7] * t[2]), -(R[2] * t[0] + R[5] * t[1] + R[8] * t[2])];
  const sampler = makeBoardSampler(scene.board);
  const th = scene.worldRotZ ?? 0, cth = Math.cos(th), sth = Math.sin(th);
  const Lw = scene.lightWorld ?? [0.35, -0.45, 0.82];
  const Ln = Math.hypot(...Lw);
  const Lb: [number, number, number] = [(cth * Lw[0] + sth * Lw[1]) / Ln, (-sth * Lw[0] + cth * Lw[1]) / Ln, Lw[2] / Ln]; // Rz(-θ) L
  const amb = scene.ambient ?? 0.45;
  const paper = scene.paper ?? [0.92, 0.92, 0.9];
  const albedo = scene.albedo ?? [0.55, 0.55, 0.58];
  const speckle = scene.speckle ?? 0, sscale = scene.speckleScale ?? 0.7;
  const table = scene.tableColor ?? [0.42, 0.3, 0.2];
  const rnd = mulberry(o.seed ?? 1);

  const zbuf = new Float32Array(W * H).fill(Infinity);
  const tid = new Int32Array(W * H).fill(-1);
  const bb0 = new Float32Array(W * H), bb1 = new Float32Array(W * H);
  const mesh = scene.mesh;
  let faceN: Float32Array | null = null, vertN: Float32Array | null = null;
  let shMap: Float32Array | null = null;
  const sm = { u: [0, 0, 0], v: [0, 0, 0], umin: 0, vmin: 0, res: 0, n: 512 };

  if (mesh) {
    const P = mesh.positions, T = mesh.indices, nT = T.length / 3, nV = P.length / 3;
    faceN = new Float32Array(nT * 3);
    vertN = new Float32Array(nT * 9);
    for (let i = 0; i < nT; i++) {
      const a = T[3 * i] * 3, b = T[3 * i + 1] * 3, c = T[3 * i + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      faceN[3 * i] = nx; faceN[3 * i + 1] = ny; faceN[3 * i + 2] = nz;
    }
    // normales de sommet lissées (seuil 40°)
    const cnt = new Int32Array(nV + 1);
    for (let i = 0; i < T.length; i++) cnt[T[i] + 1]++;
    for (let i = 0; i < nV; i++) cnt[i + 1] += cnt[i];
    const fill = new Int32Array(nV), adj = new Int32Array(T.length);
    for (let i = 0; i < nT; i++) for (let k = 0; k < 3; k++) { const v = T[3 * i + k]; adj[cnt[v] + fill[v]++] = i; }
    const cs = Math.cos((40 * Math.PI) / 180);
    for (let i = 0; i < nT; i++) for (let k = 0; k < 3; k++) {
      const v = T[3 * i + k];
      let sx = 0, sy = 0, sz = 0;
      for (let q = cnt[v]; q < cnt[v + 1]; q++) {
        const j = adj[q];
        const d = faceN[3 * i] * faceN[3 * j] + faceN[3 * i + 1] * faceN[3 * j + 1] + faceN[3 * i + 2] * faceN[3 * j + 2];
        if (d > cs) { sx += faceN[3 * j]; sy += faceN[3 * j + 1]; sz += faceN[3 * j + 2]; }
      }
      const l = Math.hypot(sx, sy, sz) || 1;
      vertN[9 * i + 3 * k] = sx / l; vertN[9 * i + 3 * k + 1] = sy / l; vertN[9 * i + 3 * k + 2] = sz / l;
    }
    // ---- rastérisation z-buffer ----
    const xc = new Float32Array(nV), yc = new Float32Array(nV), zc = new Float32Array(nV);
    for (let i = 0; i < nV; i++) {
      const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
      xc[i] = R[0] * x + R[1] * y + R[2] * z + t[0]; yc[i] = R[3] * x + R[4] * y + R[5] * z + t[1]; zc[i] = R[6] * x + R[7] * y + R[8] * z + t[2];
    }
    for (let i = 0; i < nT; i++) {
      const a = T[3 * i], b = T[3 * i + 1], c = T[3 * i + 2];
      if (zc[a] < 1 || zc[b] < 1 || zc[c] < 1) continue;
      const x0 = fx * xc[a] / zc[a] + cx, y0 = fy * yc[a] / zc[a] + cy;
      const x1 = fx * xc[b] / zc[b] + cx, y1 = fy * yc[b] / zc[b] + cy;
      const x2 = fx * xc[c] / zc[c] + cx, y2 = fy * yc[c] / zc[c] + cy;
      const den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
      if (Math.abs(den) < 1e-9) continue;
      const minx = Math.max(0, Math.ceil(Math.min(x0, x1, x2))), maxx = Math.min(W - 1, Math.floor(Math.max(x0, x1, x2)));
      const miny = Math.max(0, Math.ceil(Math.min(y0, y1, y2))), maxy = Math.min(H - 1, Math.floor(Math.max(y0, y1, y2)));
      const iz0 = 1 / zc[a], iz1 = 1 / zc[b], iz2 = 1 / zc[c];
      for (let y = miny; y <= maxy; y++) for (let x = minx; x <= maxx; x++) {
        const l0 = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / den;
        const l1 = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / den;
        const l2 = 1 - l0 - l1;
        if (l0 < -1e-7 || l1 < -1e-7 || l2 < -1e-7) continue;
        const iz = l0 * iz0 + l1 * iz1 + l2 * iz2;
        const z = 1 / iz;
        const p = y * W + x;
        if (z < zbuf[p]) { zbuf[p] = z; tid[p] = i; bb0[p] = l0 * iz0 * z; bb1[p] = l1 * iz1 * z; }
      }
    }
    // ---- carte d'ombre orthographique ----
    if (o.shadows !== false) {
      const w = Lb;
      const upv = Math.abs(w[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      let ux = w[1] * upv[2] - w[2] * upv[1], uy = w[2] * upv[0] - w[0] * upv[2], uz = w[0] * upv[1] - w[1] * upv[0];
      const ul = Math.hypot(ux, uy, uz); ux /= ul; uy /= ul; uz /= ul;
      const vx = w[1] * uz - w[2] * uy, vy = w[2] * ux - w[0] * uz, vz = w[0] * uy - w[1] * ux;
      sm.u = [ux, uy, uz]; sm.v = [vx, vy, vz];
      const bb = boundingBox(mesh);
      const rad = Math.hypot(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2]) * 0.5 + 4;
      const mid = [(bb.max[0] + bb.min[0]) / 2, (bb.max[1] + bb.min[1]) / 2, bb.max[2] / 2];
      sm.umin = mid[0] * ux + mid[1] * uy + mid[2] * uz - rad; sm.vmin = mid[0] * vx + mid[1] * vy + mid[2] * vz - rad;
      sm.res = (2 * rad) / sm.n;
      shMap = new Float32Array(sm.n * sm.n).fill(-Infinity);
      const su = new Float32Array(nV), sv = new Float32Array(nV), sh = new Float32Array(nV);
      for (let i = 0; i < nV; i++) {
        const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
        su[i] = (x * ux + y * uy + z * uz - sm.umin) / sm.res; sv[i] = (x * vx + y * vy + z * vz - sm.vmin) / sm.res; sh[i] = x * w[0] + y * w[1] + z * w[2];
      }
      for (let i = 0; i < nT; i++) {
        const a = T[3 * i], b = T[3 * i + 1], c = T[3 * i + 2];
        const x0 = su[a], y0 = sv[a], x1 = su[b], y1 = sv[b], x2 = su[c], y2 = sv[c];
        const den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
        if (Math.abs(den) < 1e-9) continue;
        const minx = Math.max(0, Math.ceil(Math.min(x0, x1, x2))), maxx = Math.min(sm.n - 1, Math.floor(Math.max(x0, x1, x2)));
        const miny = Math.max(0, Math.ceil(Math.min(y0, y1, y2))), maxy = Math.min(sm.n - 1, Math.floor(Math.max(y0, y1, y2)));
        for (let y = miny; y <= maxy; y++) for (let x = minx; x <= maxx; x++) {
          const l0 = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / den, l1 = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / den, l2 = 1 - l0 - l1;
          if (l0 < -1e-7 || l1 < -1e-7 || l2 < -1e-7) continue;
          const h = l0 * sh[a] + l1 * sh[b] + l2 * sh[c];
          const p = y * sm.n + x;
          if (h > shMap[p]) shMap[p] = h;
        }
      }
    }
  }
  const lit = (px: number, py: number, pz: number, bias: number): number => {
    if (!shMap) return 1;
    const x = (px * sm.u[0] + py * sm.u[1] + pz * sm.u[2] - sm.umin) / sm.res, y = (px * sm.v[0] + py * sm.v[1] + pz * sm.v[2] - sm.vmin) / sm.res;
    const h = px * Lb[0] + py * Lb[1] + pz * Lb[2];
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xi = Math.round(x) + dx, yi = Math.round(y) + dy;
      if (xi < 0 || yi < 0 || xi >= sm.n || yi >= sm.n) { s += 1; n++; continue; }
      s += shMap[yi * sm.n + xi] > h + bias ? 0 : 1; n++;
    }
    return s / n;
  };

  const img = new Float32Array(W * H * 3);
  const maskS = new Uint8Array(W * H);
  const depthS = new Float32Array(W * H);
  const dirc = new Float64Array(3);
  for (let y = 0; y < H; y++) {
    const vy = (y - cy) / fy;
    for (let x = 0; x < W; x++) {
      const vx = (x - cx) / fx;
      // direction dans le repère planche : Rᵀ (vx, vy, 1)
      dirc[0] = R[0] * vx + R[3] * vy + R[6]; dirc[1] = R[1] * vx + R[4] * vy + R[7]; dirc[2] = R[2] * vx + R[5] * vy + R[8];
      const p = y * W + x;
      const zm = zbuf[p];
      let zp = Infinity;
      if (dirc[2] < -1e-9) zp = -C[2] / dirc[2];
      let r: number, g: number, b: number;
      if (zm < zp) {
        const i = tid[p];
        const l0 = bb0[p], l1 = bb1[p], l2 = 1 - l0 - l1;
        const hx = C[0] + zm * dirc[0], hy = C[1] + zm * dirc[1], hz = C[2] + zm * dirc[2];
        const vn = vertN!;
        let nx = l0 * vn[9 * i] + l1 * vn[9 * i + 3] + l2 * vn[9 * i + 6];
        let ny = l0 * vn[9 * i + 1] + l1 * vn[9 * i + 4] + l2 * vn[9 * i + 7];
        let nz = l0 * vn[9 * i + 2] + l1 * vn[9 * i + 5] + l2 * vn[9 * i + 8];
        const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
        const diff = Math.max(0, nx * Lb[0] + ny * Lb[1] + nz * Lb[2]);
        const sh = diff > 0 ? lit(hx, hy, hz, 0.35) : 1;
        let tex = 1;
        if (speckle > 0) tex = 1 + speckle * ((vnoise3(hx / sscale, hy / sscale, hz / sscale) - 0.5) * 2 + 0.5 * (vnoise3(hx / (sscale * 2.7) + 9, hy / (sscale * 2.7), hz / (sscale * 2.7)) - 0.5) * 2);
        const k = (amb + (1 - amb) * diff * sh) * tex;
        r = albedo[0] * k; g = albedo[1] * k; b = albedo[2] * k;
        maskS[p] = 1; depthS[p] = zm;
      } else if (zp < Infinity) {
        const hx = C[0] + zp * dirc[0], hy = C[1] + zp * dirc[1];
        const v = sampler(hx, hy);
        const diff = Math.max(0, Lb[2]);
        const sh = lit(hx, hy, 0, 0.05);
        const k = amb + (1 - amb) * diff * sh;
        if (v === null) {
          const wx = cth * hx - sth * hy, wy = sth * hx + cth * hy;
          const n1 = vnoise3(wx / 2.5, wy / 2.5, 0.5), n2 = vnoise3(wx / 14, wy / 40, 3.5), n3 = vnoise3(wx / 60, wy / 60, 7.5);
          const tx = 0.55 + 0.5 * n2 + 0.25 * n1 + 0.3 * n3;
          r = table[0] * tx * k; g = table[1] * tx * k; b = table[2] * tx * k;
        } else {
          const inZone = scene.zoneTint && ((scene.board.zone.shape === 'disc' && hx * hx + hy * hy < scene.board.zone.radius ** 2) ||
            (scene.board.zone.shape === 'rect' && Math.abs(hx) < scene.board.zone.hx && Math.abs(hy) < scene.board.zone.hy));
          const base = inZone ? scene.zoneTint! : paper;
          const ink = 0.06;
          r = (v * base[0] + (1 - v) * ink) * k; g = (v * base[1] + (1 - v) * ink) * k; b = (v * base[2] + (1 - v) * ink) * k;
        }
      } else { r = 0.55; g = 0.6; b = 0.68; }
      img[3 * p] = r; img[3 * p + 1] = g; img[3 * p + 2] = b;
    }
  }
  // ---- sous-échantillonnage ----
  const w0 = K.width, h0 = K.height;
  let out: Float32Array = new Float32Array(w0 * h0 * 3);
  const mask = new Uint8Array(w0 * h0), depth = new Float32Array(w0 * h0);
  const inv = 1 / (ss * ss);
  for (let y = 0; y < h0; y++) for (let x = 0; x < w0; x++) {
    let r = 0, g = 0, b = 0, m = 0, d = 0;
    for (let dy = 0; dy < ss; dy++) for (let dx = 0; dx < ss; dx++) {
      const p = (y * ss + dy) * W + x * ss + dx;
      r += img[3 * p]; g += img[3 * p + 1]; b += img[3 * p + 2]; m += maskS[p]; d += depthS[p];
    }
    const q = y * w0 + x;
    out[3 * q] = r * inv; out[3 * q + 1] = g * inv; out[3 * q + 2] = b * inv;
    mask[q] = m * inv >= 0.5 ? 1 : 0; depth[q] = m > 0 ? d / m : 0;
  }
  // ---- distorsion par ré-échantillonnage inverse ----
  const hasDist = o.distort && (K.k1 || K.k2 || K.p1 || K.p2 || K.k3);
  if (hasDist) {
    const src = out; out = new Float32Array(w0 * h0 * 3);
    const mk = new Uint8Array(w0 * h0), dp = new Float32Array(w0 * h0);
    // K des images sans distorsion = K (mêmes fx, fy, cx, cy)
    for (let y = 0; y < h0; y++) for (let x = 0; x < w0; x++) {
      const [nx, ny] = undistortPixel(K, x, y);
      const u = K.fx * nx + K.cx, v = K.fy * ny + K.cy;
      const q = y * w0 + x;
      const x0 = Math.floor(u), y0 = Math.floor(v);
      if (x0 < 0 || y0 < 0 || x0 >= w0 - 1 || y0 >= h0 - 1) { out[3 * q] = out[3 * q + 1] = out[3 * q + 2] = 0.1; continue; }
      const ax = u - x0, ay = v - y0;
      for (let c = 0; c < 3; c++) {
        const i00 = 3 * (y0 * w0 + x0) + c, i10 = i00 + 3, i01 = i00 + 3 * w0, i11 = i01 + 3;
        out[3 * q + c] = (src[i00] * (1 - ax) + src[i10] * ax) * (1 - ay) + (src[i01] * (1 - ax) + src[i11] * ax) * ay;
      }
      const nn = Math.round(u) + Math.round(v) * w0;
      mk[q] = mask[nn]; dp[q] = depth[nn];
    }
    mask.set(mk); depth.set(dp);
  }
  // ---- flou (gaussien σ) + flou de mouvement ----
  const blurred = (src: Float32Array, sigma: number, motion?: [number, number]) => {
    let cur = src;
    if (sigma > 0.05) {
      const rr = Math.max(1, Math.ceil(sigma * 3)), kk = new Float32Array(2 * rr + 1);
      let s = 0; for (let i = -rr; i <= rr; i++) { kk[i + rr] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += kk[i + rr]; }
      for (let i = 0; i < kk.length; i++) kk[i] /= s;
      const tmp = new Float32Array(cur.length), res = new Float32Array(cur.length);
      for (let y = 0; y < h0; y++) for (let x = 0; x < w0; x++) for (let c = 0; c < 3; c++) {
        let a = 0; for (let i = -rr; i <= rr; i++) a += kk[i + rr] * cur[3 * (y * w0 + Math.min(w0 - 1, Math.max(0, x + i))) + c];
        tmp[3 * (y * w0 + x) + c] = a;
      }
      for (let y = 0; y < h0; y++) for (let x = 0; x < w0; x++) for (let c = 0; c < 3; c++) {
        let a = 0; for (let i = -rr; i <= rr; i++) a += kk[i + rr] * tmp[3 * (Math.min(h0 - 1, Math.max(0, y + i)) * w0 + x) + c];
        res[3 * (y * w0 + x) + c] = a;
      }
      cur = res;
    }
    if (motion && (motion[0] || motion[1])) {
      const len = Math.hypot(motion[0], motion[1]), nS = Math.max(2, Math.ceil(len * 2) + 1);
      const res = new Float32Array(cur.length);
      for (let y = 0; y < h0; y++) for (let x = 0; x < w0; x++) for (let c = 0; c < 3; c++) {
        let a = 0;
        for (let s = 0; s < nS; s++) {
          const f = s / (nS - 1) - 0.5;
          const xx = Math.min(w0 - 1, Math.max(0, Math.round(x + motion[0] * f))), yy = Math.min(h0 - 1, Math.max(0, Math.round(y + motion[1] * f)));
          a += cur[3 * (yy * w0 + xx) + c];
        }
        res[3 * (y * w0 + x) + c] = a / nS;
      }
      cur = res;
    }
    return cur;
  };
  out = blurred(out, o.blur ?? 0.6, o.motion);
  const gain = o.gain ?? 1, noise = o.noise ?? 0;
  const rgb = new Uint8Array(w0 * h0 * 3);
  for (let i = 0; i < rgb.length; i++) {
    let v = out[i] * gain * 255;
    if (noise > 0) { const u1 = Math.max(1e-9, rnd()), u2 = rnd(); v += noise * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); }
    rgb[i] = v < 0 ? 0 : v > 255 ? 255 : v + 0.5;
  }
  return { rgb, width: w0, height: h0, mask, depth };
}
