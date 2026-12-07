import type { Board } from '../aruco/board';
import { Intrinsics, Pose, hasDistortion, scaleIntrinsics, distortNormalized, undistortPixel } from '../camera/model';
import type { TriMesh } from '../mesh/mesh';
import { computeHullField, Grid, HullView, occupiedBounds, quantizeSD } from '../recon/hull';
import { marchingTetrahedra } from '../recon/marching';
import { erode } from '../seg/mask';
import { fillPolygon, segmentView, softSignedDistance, SegView, SegContext, Stroke, SegResult } from '../seg/segment';

export interface InputView {
  id: number;
  rgb: Uint8Array | Uint8ClampedArray; width: number; height: number;
  pose: Pose;
  /** coins des repères détectés (px, image d'origine) : [x0,y0,…,x3,y3] par repère */
  markers?: Float64Array[];
}
export interface ReconParams {
  workingWidth?: number;      // largeur de travail (px) pour segmentation + enveloppe
  maxHeight?: number;         // hauteur max d'objet (mm)
  voxels?: number;            // résolution cible le long du plus grand côté de l'objet
  tolerance?: number;         // vues autorisées à contredire (0..3)
  rounds?: number;            // tours segmentation/enveloppe (≥ 1)
  strokes?: Map<number, Stroke[]>;   // graines utilisateur par id de vue (coordonnées à la largeur de travail)
  onProgress?: (stage: string, frac: number) => void;
  cancelled?: () => boolean;
  /** surcharge de marge de borne (mm) */
  margin?: number;
  /** couleur imprimée de la zone libre (RVB 0..255) si planche colorée */
  tint?: [number, number, number];
}
export interface ReconOutput {
  mesh: TriMesh;
  grid: Grid;
  field: Float32Array;
  views: PreparedView[];
  masks: Uint8Array[];
  stats: { voxelMm: number; gridDims: [number, number, number]; tris: number; timings: Record<string, number> };
}
export interface PreparedView extends SegView { id: number; markerQuads?: number[][]; allMarkerQuads?: number[][] }

/** Rectifie (supprime la distorsion) et redimensionne une image RGB vers la largeur voulue : K' sans distorsion. */
export function rectifyView(v: InputView, Kfull: Intrinsics, targetW: number): PreparedView {
  // K donnée à la résolution d'origine ; ramenée à la taille réelle des pixels fournis
  const K = v.width !== Kfull.width ? scaleIntrinsics(Kfull, v.width / Kfull.width) : Kfull;
  const s = Math.min(1, targetW / v.width);
  const Ks = scaleIntrinsics(K, s);
  const outW = Math.round(v.width * s), outH = Math.round(v.height * s);
  Ks.width = outW; Ks.height = outH;
  Ks.k1 = Ks.k2 = Ks.p1 = Ks.p2 = Ks.k3 = 0;
  // pré-réduction par blocs si facteur ≥ 2
  let src = v.rgb as Uint8Array, sw = v.width, sh = v.height;
  const f = Math.floor(1 / s);
  if (f >= 2) {
    const nw = Math.floor(sw / f), nh = Math.floor(sh / f), o = new Uint8Array(nw * nh * 3), f2 = f * f;
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) for (let c = 0; c < 3; c++) {
      let a = 0; for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) a += src[((y * f + dy) * sw + x * f + dx) * 3 + c];
      o[(y * nw + x) * 3 + c] = a / f2 + 0.5;
    }
    src = o; sw = nw; sh = nh;
  }
  const kx = sw / v.width, ky = sh / v.height; // échelle source (après pré-réduction) vs plein-résolution
  const out = new Uint8Array(outW * outH * 3);
  const dist = hasDistortion(K);
  for (let y = 0; y < outH; y++) for (let x = 0; x < outW; x++) {
    // pixel de sortie → coordonnées normalisées → pixel plein-résolution (avec distorsion) → pixel source
    const xn = (x - Ks.cx) / Ks.fx, yn = (y - Ks.cy) / Ks.fy;
    let uf: number, vf: number;
    if (dist) { const [xd, yd] = distortNormalized(K, xn, yn); uf = K.fx * xd + K.cx; vf = K.fy * yd + K.cy; }
    else { uf = K.fx * xn + K.cx; vf = K.fy * yn + K.cy; }
    const u = (uf + 0.5) * kx - 0.5, vv = (vf + 0.5) * ky - 0.5;
    const uc = Math.min(sw - 1.001, Math.max(0, u)), vc = Math.min(sh - 1.001, Math.max(0, vv));
    const x0 = uc | 0, y0 = vc | 0, fx = uc - x0, fy = vc - y0;
    const i00 = (y0 * sw + x0) * 3;
    for (let c = 0; c < 3; c++) {
      const a = src[i00 + c] * (1 - fx) + src[i00 + 3 + c] * fx;
      const b = src[i00 + sw * 3 + c] * (1 - fx) + src[i00 + sw * 3 + 3 + c] * fx;
      out[(y * outW + x) * 3 + c] = a * (1 - fy) + b * fy + 0.5;
    }
  }
  const markerQuads = v.markers?.map((m) => {
    const q: number[] = [];
    for (let k = 0; k < 4; k++) {
      const [xn, yn] = undistortPixel(K, m[2 * k], m[2 * k + 1]);
      q.push(Ks.fx * xn + Ks.cx, Ks.fy * yn + Ks.cy);
    }
    return q;
  });
  return { id: v.id, rgb: out, width: outW, height: outH, K: Ks, pose: v.pose, markerQuads };
}

import { markerCornersBoard } from '../aruco/board';
import { transformPoint } from '../camera/model';
function projectMarkers(board: Board, v: PreparedView): number[][] {
  const out: number[][] = [];
  for (const m of board.markers) {
    const c = markerCornersBoard(m);
    const q: number[] = [];
    let ok = true;
    for (let k = 0; k < 4; k++) {
      const p = transformPoint(v.pose, [c[2 * k], c[2 * k + 1], 0]);
      if (p[2] < 5) { ok = false; break; }
      q.push(v.K.fx * p[0] / p[2] + v.K.cx, v.K.fy * p[1] / p[2] + v.K.cy);
    }
    if (ok) out.push(q);
  }
  return out;
}

function hullViewsFrom(prepared: PreparedView[], results: SegResult[]): HullView[] {
  return prepared.map((v, i) => ({
    pose: v.pose, K: v.K, width: v.width, height: v.height,
    sd: quantizeSD(softSignedDistance(results[i].mask, results[i].prob, v.width, v.height)), sdScale: 16,
  }));
}

/** Silhouette d'un maillage dans une vue (remplissage des triangles projetés). */
export function meshSilhouette(mesh: TriMesh, v: SegView): Uint8Array {
  const { width: w, height: h, K, pose } = v;
  const m = new Uint8Array(w * h);
  const P = mesh.positions, T = mesh.indices;
  const px = new Float32Array(P.length / 3), py = new Float32Array(P.length / 3), ok = new Uint8Array(P.length / 3);
  const R = pose.R, t = pose.t;
  for (let i = 0; i < px.length; i++) {
    const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
    const zc = R[6] * x + R[7] * y + R[8] * z + t[2];
    if (zc < 5) continue;
    px[i] = K.fx * (R[0] * x + R[1] * y + R[2] * z + t[0]) / zc + K.cx; py[i] = K.fy * (R[3] * x + R[4] * y + R[5] * z + t[1]) / zc + K.cy; ok[i] = 1;
  }
  for (let i = 0; i < T.length; i += 3) {
    const a = T[i], b = T[i + 1], c = T[i + 2];
    if (!ok[a] || !ok[b] || !ok[c]) continue;
    const x0 = Math.max(0, Math.floor(Math.min(px[a], px[b], px[c]))), x1 = Math.min(w - 1, Math.ceil(Math.max(px[a], px[b], px[c])));
    const y0 = Math.max(0, Math.floor(Math.min(py[a], py[b], py[c]))), y1 = Math.min(h - 1, Math.ceil(Math.max(py[a], py[b], py[c])));
    if (x1 < x0 || y1 < y0) continue;
    if ((x1 - x0 + 1) * (y1 - y0 + 1) <= 4) { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) m[y * w + x] = 1; continue; }
    const poly: [number, number][] = [[px[a], py[a]], [px[b], py[b]], [px[c], py[c]]];
    // remplissage local
    const minY = Math.max(0, Math.ceil(Math.min(py[a], py[b], py[c]))), maxY = Math.min(h - 1, Math.floor(Math.max(py[a], py[b], py[c])));
    for (let y = minY; y <= maxY; y++) {
      const xs: number[] = [];
      for (let e = 0; e < 3; e++) {
        const p = poly[e], q = poly[(e + 1) % 3];
        if ((p[1] <= y && q[1] > y) || (q[1] <= y && p[1] > y)) xs.push(p[0] + ((y - p[1]) / (q[1] - p[1])) * (q[0] - p[0]));
      }
      if (xs.length >= 2) { const lo = Math.max(0, Math.floor(Math.min(...xs))), hi = Math.min(w - 1, Math.ceil(Math.max(...xs))); for (let x = lo; x <= hi; x++) m[y * w + x] = 1; }
    }
    // pixels des sommets (pour les triangles très fins)
    for (const q of poly) { const xx = Math.round(q[0]), yy = Math.round(q[1]); if (xx >= 0 && yy >= 0 && xx < w && yy < h) m[yy * w + xx] = 1; }
  }
  return m;
}

function sampleFG(prepared: PreparedView[], results: SegResult[], sil: (Uint8Array | null)[], perView = 500): Float32Array {
  const out: number[] = [];
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  prepared.forEach((v, i) => {
    const core = sil[i] ? erode(results[i].mask, v.width, v.height, 3) : erode(results[i].mask, v.width, v.height, 2);
    const idx: number[] = [];
    for (let p = 0; p < core.length; p++) if (core[p]) idx.push(p);
    if (!idx.length) return;
    for (let k = 0; k < perView; k++) { const p = idx[Math.floor(rnd() * idx.length)]; out.push(v.rgb[3 * p], v.rgb[3 * p + 1], v.rgb[3 * p + 2]); }
  });
  return Float32Array.from(out);
}

function fieldBounds(views: HullView[], board: Board, maxHeight: number, tolerance: number, cancelled?: () => boolean) {
  let hx: number, hy: number;
  if (board.zone.shape === 'disc') { hx = hy = board.zone.radius + 3; } else { hx = board.zone.hx + 3; hy = board.zone.hy + 3; }
  const h = Math.max(1.0, Math.max(hx, hy) / 45);
  const g: Grid = { nx: Math.ceil((2 * hx) / h) + 1, ny: Math.ceil((2 * hy) / h) + 1, nz: Math.ceil(maxHeight / h) + 1, ox: -hx, oy: -hy, oz: 0, h };
  const f = computeHullField(views, g, { tolerance, far: 3 * h, cancelled });
  return { g, f, bounds: occupiedBounds(f, g) };
}

export function reconstructHull(inputViews: InputView[], K: Intrinsics, board: Board, params: ReconParams = {}): ReconOutput {
  const t0 = Date.now();
  const timings: Record<string, number> = {};
  const tick = (k: string, t: number) => { timings[k] = (timings[k] ?? 0) + (Date.now() - t); };
  const W = params.workingWidth ?? 800;
  const maxH = params.maxHeight ?? 100;
  const tol = params.tolerance ?? 1;
  const rounds = Math.max(1, params.rounds ?? 2);
  const prog = params.onProgress ?? (() => {});
  const cancel = () => { if (params.cancelled?.()) throw new Error('annulé'); };

  let t = Date.now();
  const prepared: PreparedView[] = [];
  inputViews.forEach((v, i) => { cancel(); prepared.push(rectifyView(v, K, W)); prog('Préparation des images', (i + 1) / inputViews.length); });
  tick('rectification', t);

  let results: SegResult[] = [];
  let sils: (Uint8Array | null)[] = prepared.map(() => null);
  let fgSamples: Float32Array | undefined;
  let hullViews: HullView[] = [];
  let coarse: ReturnType<typeof fieldBounds> | null = null;
  for (let round = 0; round < rounds; round++) {
    t = Date.now();
    results = [];
    for (let i = 0; i < prepared.length; i++) {
      cancel();
      const ctx: SegContext = { fgSamples, hullSilhouette: sils[i] ?? undefined, strokes: params.strokes?.get(prepared[i].id), markerQuads: prepared[i].markerQuads, allMarkerQuads: projectMarkers(board, prepared[i]) };
      results.push(segmentView(prepared[i], board, { maxHeight: maxH, seed: 7 + i, tint: params.tint }, ctx));
      prog(`Segmentation (tour ${round + 1}/${rounds})`, (i + 1) / prepared.length);
    }
    tick(`segmentation${round + 1}`, t);
    t = Date.now();
    hullViews = hullViewsFrom(prepared, results);
    coarse = fieldBounds(hullViews, board, maxH, tol, params.cancelled);
    tick(`enveloppe_grossière${round + 1}`, t);
    if (!coarse.bounds) throw new Error('Aucun objet détecté dans la zone de la planche (vérifiez la pièce, le contraste et la zone libre).');
    if (round < rounds - 1) {
      // silhouettes de l'enveloppe courante → contrainte et échantillons d'objet pour le tour suivant
      t = Date.now();
      const m = marchingTetrahedra(coarse.f, coarse.g);
      sils = prepared.map((v) => meshSilhouette(m, v));
      fgSamples = sampleFG(prepared, results, sils);
      tick('silhouettes', t);
    }
  }
  // ---- enveloppe fine ----
  t = Date.now();
  const b = coarse!.bounds!;
  const margin = params.margin ?? 2;
  const lo = [b.min[0] - margin - coarse!.g.h, b.min[1] - margin - coarse!.g.h, 0];
  const hi = [b.max[0] + margin + coarse!.g.h, b.max[1] + margin + coarse!.g.h, b.max[2] + margin + coarse!.g.h];
  const longest = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const hv = longest / (params.voxels ?? 256);
  const g: Grid = {
    nx: Math.ceil((hi[0] - lo[0]) / hv) + 1, ny: Math.ceil((hi[1] - lo[1]) / hv) + 1, nz: Math.ceil((hi[2] - lo[2]) / hv) + 1,
    ox: lo[0], oy: lo[1], oz: lo[2] - hv * 1.5, h: hv,
  };
  g.nz += 1;
  const field = computeHullField(hullViews, g, { tolerance: tol, far: 3 * hv, cancelled: params.cancelled, onProgress: (f) => prog('Enveloppe visuelle', f) });
  tick('enveloppe_fine', t);
  t = Date.now();
  const mesh = marchingTetrahedra(field, g);
  tick('marching', t);
  void fillPolygon;
  timings.total = Date.now() - t0;
  return { mesh, grid: g, field, views: prepared, masks: results.map((r) => r.mask), stats: { voxelMm: hv, gridDims: [g.nx, g.ny, g.nz], tris: mesh.indices.length / 3, timings } };
}
