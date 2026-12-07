import type { Board } from '../aruco/board';
import { Intrinsics, Pose, transformPoint } from '../camera/model';
import { GMM, fitGMM, gmmNLL } from './gmm';
import { close, dilate, edt, erode, fillSmallHoles, keepLargest, open } from './mask';

export interface SegView {
  rgb: Uint8Array | Uint8ClampedArray; width: number; height: number;
  K: Intrinsics;   // sans distorsion (image déjà rectifiée)
  pose: Pose;
}
export interface SegParams {
  /** hauteur max d'objet considérée (mm) */
  maxHeight: number;
  /** marge de la zone libre (mm) autour de la zone nominale */
  zoneMargin?: number;
  seed?: number;
  /** couleur imprimée de la zone libre (planche « colorée », valeurs 0..255) : active le modèle de fond teinté + ombres */
  tint?: [number, number, number];
}
/** Graines utilisateur (coordonnées image de la vue) : label 1 = objet, 0 = fond. */
export interface Stroke { x: number; y: number; r: number; label: 0 | 1 }

export interface SegResult { mask: Uint8Array; prob: Float32Array; prior: Uint8Array; fgCount: number }

/** Contour de la zone libre à z=0 (polygone). */
export function footprintPolygon(board: Board, margin = 0): [number, number][] {
  const out: [number, number][] = [];
  if (board.zone.shape === 'disc') {
    const r = board.zone.radius + margin;
    for (let i = 0; i < 72; i++) { const a = (2 * Math.PI * i) / 72; out.push([r * Math.cos(a), r * Math.sin(a)]); }
  } else {
    const hx = board.zone.hx + margin, hy = board.zone.hy + margin;
    out.push([-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]);
  }
  return out;
}

function convexHull(pts: [number, number][]): [number, number][] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: [number, number][] = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  const up: [number, number][] = [];
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  lo.pop(); up.pop();
  return lo.concat(up);
}

export function fillPolygon(poly: [number, number][], w: number, h: number): Uint8Array {
  const m = new Uint8Array(w * h);
  let miny = Infinity, maxy = -Infinity;
  for (const p of poly) { if (p[1] < miny) miny = p[1]; if (p[1] > maxy) maxy = p[1]; }
  for (let y = Math.max(0, Math.ceil(miny)); y <= Math.min(h - 1, Math.floor(maxy)); y++) {
    const xs: number[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2)
      for (let x = Math.max(0, Math.ceil(xs[i])); x <= Math.min(w - 1, Math.floor(xs[i + 1])); x++) m[y * w + x] = 1;
  }
  return m;
}

/** Image de l'a priori géométrique : enveloppe convexe du cylindre/prisme zone × [0, maxHeight]. */
export function geometricPrior(view: SegView, board: Board, maxHeight: number, margin = 0): Uint8Array {
  const fp = footprintPolygon(board, margin);
  const pts: [number, number][] = [];
  for (const z of [0, maxHeight]) for (const [x, y] of fp) {
    const c = transformPoint(view.pose, [x, y, z]);
    if (c[2] < 5) continue;
    pts.push([view.K.fx * c[0] / c[2] + view.K.cx, view.K.fy * c[1] / c[2] + view.K.cy]);
  }
  if (pts.length < 3) return new Uint8Array(view.width * view.height);
  return fillPolygon(convexHull(pts), view.width, view.height);
}

function gaussBlurF(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const r = Math.max(1, Math.ceil(sigma * 2.5)), k = new Float32Array(2 * r + 1);
  let s = 0; for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let a = 0; for (let i = -r; i <= r; i++) a += k[i + r] * src[y * w + Math.min(w - 1, Math.max(0, x + i))]; tmp[y * w + x] = a; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let a = 0; for (let i = -r; i <= r; i++) a += k[i + r] * tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x]; out[y * w + x] = a; }
  return out;
}

export function rgb2hsv(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 1e-9) { if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h *= 60; if (h < 0) h += 360; }
  return [h, mx > 0 ? d / mx : 0, mx];
}

function collect(rgb: ArrayLike<number>, idx: number[], maxN: number, rnd: () => number): Float32Array {
  const n = Math.min(maxN, idx.length);
  const out = new Float32Array(3 * n);
  const stride = idx.length / n;
  for (let i = 0; i < n; i++) {
    const p = idx[Math.min(idx.length - 1, Math.floor(i * stride + rnd() * stride))];
    out[3 * i] = rgb[3 * p]; out[3 * i + 1] = rgb[3 * p + 1]; out[3 * i + 2] = rgb[3 * p + 2];
  }
  return out;
}

export interface SegContext {
  /** échantillons de couleur « objet » partagés entre vues (RGB entrelacé), après un premier tour */
  fgSamples?: Float32Array;
  /** silhouette de l'enveloppe visuelle courante dans cette vue (0/1) : contrainte du tour 2+ */
  hullSilhouette?: Uint8Array;
  strokes?: Stroke[];
  /** quadrilatères (8 nombres, px de la vue rectifiée) de repères détectés : fond sûr (encre + papier) */
  markerQuads?: number[][];
  /** tous les repères de la planche projetés avec la pose (détectés ou non) : exclus de la modélisation couleur */
  allMarkerQuads?: number[][];
}

/** Segmentation d'une vue : a priori géométrique + GMM fond/objet + nettoyage morphologique. */
export function segmentView(view: SegView, board: Board, params: SegParams, ctx: SegContext = {}): SegResult {
  const { width: w, height: h, rgb } = view;
  const rnd = (() => { let s = (params.seed ?? 1) | 0; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  const prior = geometricPrior(view, board, params.maxHeight, params.zoneMargin ?? 3);
  const sil = ctx.hullSilhouette;
  // zone autorisée : prior ∩ (enveloppe dilatée) au tour ≥ 2
  let allowed = prior;
  if (sil) { const sd = dilate(sil, w, h, 3); allowed = new Uint8Array(w * h); for (let i = 0; i < allowed.length; i++) allowed[i] = prior[i] & sd[i]; }

  const quadMask = (quads: number[][] | undefined, grow: number) => {
    const m = new Uint8Array(w * h);
    for (const q of quads ?? []) {
      const cx = (q[0] + q[2] + q[4] + q[6]) / 4, cy = (q[1] + q[3] + q[5] + q[7]) / 4;
      const poly: [number, number][] = [];
      for (let k = 0; k < 4; k++) poly.push([cx + (q[2 * k] - cx) * grow, cy + (q[2 * k + 1] - cy) * grow]);
      const f = fillPolygon(poly, w, h);
      for (let p = 0; p < f.length; p++) if (f[p]) m[p] = 1;
    }
    return m;
  };
  const detectedMarkers = quadMask(ctx.markerQuads, 1.3);    // fond certain (visibles, non occultés)
  const anyMarkers = quadMask(ctx.allMarkerQuads, 1.45);      // hors modèle couleur
  // les repères détectés sont du fond certain : on les retire de la zone autorisée
  { const na = new Uint8Array(allowed); for (let p = 0; p < na.length; p++) if (detectedMarkers[p]) na[p] = 0; allowed = na; }

  // bbox de la zone autorisée
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (allowed[y * w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return { mask: new Uint8Array(w * h), prob: new Float32Array(w * h), prior, fgCount: 0 };

  // ---- échantillons de fond : hors a priori (anneau proche dense + reste clairsemé) ; au tour 2 hors enveloppe ----
  const bgRef = sil ? dilate(sil, w, h, 4) : prior;
  const near = dilate(bgRef, w, h, Math.round(0.25 * Math.max(x1 - x0, y1 - y0)));
  const nearIdx: number[] = [], farIdx: number[] = [];
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const p = y * w + x;
    if (bgRef[p] || anyMarkers[p]) continue;
    (near[p] ? nearIdx : farIdx).push(p);
  }
  let bgSamp = collect(rgb, nearIdx, 9000, rnd);
  // fond lointain (ciel, décor) seulement si l'anneau proche manque d'échantillons : sinon il « explique » les pièces grises
  if (farIdx.length && nearIdx.length < 2500) {
    const far = collect(rgb, farIdx, 4000, rnd);
    const m = new Float32Array(bgSamp.length + far.length); m.set(bgSamp); m.set(far, bgSamp.length); bgSamp = m;
  }
  if (bgSamp.length < 300) return { mask: new Uint8Array(w * h), prob: new Float32Array(w * h), prior, fgCount: 0 };
  // ---- planche à zone colorée : pixels « teinte de la zone » (y compris ombrés) = fond sûr ----
  const tintHSV = params.tint ? rgb2hsv(params.tint[0], params.tint[1], params.tint[2]) : null;
  const tintLike = (p: number) => {
    const hsv = rgb2hsv(rgb[3 * p], rgb[3 * p + 1], rgb[3 * p + 2]);
    let dh = Math.abs(hsv[0] - tintHSV![0]); if (dh > 180) dh = 360 - dh;
    return dh < 32 && hsv[1] > Math.max(0.18, tintHSV![1] * 0.45) && hsv[2] > 0.1;
  };
  if (tintHSV) {
    const tl: number[] = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const p = y * w + x; if (allowed[p] && tintLike(p)) tl.push(p); }
    if (tl.length > 100) {
      const s0 = collect(rgb, tl, 5000, rnd);
      const aug = new Float32Array(s0.length);
      [0.6].forEach((f, k) => { for (let i = 0; i < s0.length; i++) aug[k * s0.length + i] = s0[i] * f; });
      const m = new Float32Array(bgSamp.length + s0.length + aug.length); m.set(bgSamp); m.set(s0, bgSamp.length); m.set(aug, bgSamp.length + s0.length); bgSamp = m;
    }
  }
  const strokes = ctx.strokes ?? [];
  const strokeIdx = (label: number) => {
    const out: number[] = [];
    for (const s of strokes) if (s.label === label)
      for (let y = Math.max(0, Math.floor(s.y - s.r)); y <= Math.min(h - 1, Math.ceil(s.y + s.r)); y++)
        for (let x = Math.max(0, Math.floor(s.x - s.r)); x <= Math.min(w - 1, Math.ceil(s.x + s.r)); x++) if ((x - s.x) ** 2 + (y - s.y) ** 2 <= s.r * s.r) out.push(y * w + x);
    return out;
  };
  const strokeBg = strokeIdx(0), strokeFg = strokeIdx(1);
  if (strokeBg.length) { const s = collect(rgb, strokeBg, 2000, rnd); const m = new Float32Array(bgSamp.length + s.length); m.set(bgSamp); m.set(s, bgSamp.length); bgSamp = m; }

  let gB: GMM = fitGMM(bgSamp, 6, 8, 1);
  // seuil de nouveauté : percentile 97 % du fond + marge (un seuil plus haut ratait les flancs sombres, peu différents du fond en couleur ;
  // les graines d'objet sont ensuite affinées par les tours de type GrabCut)
  const nll = (g: GMM, p: number) => gmmNLL(g, rgb[3 * p], rgb[3 * p + 1], rgb[3 * p + 2]);
  const bn: number[] = [];
  for (let i = 0; i < bgSamp.length / 3; i += 3) bn.push(gmmNLL(gB, bgSamp[3 * i], bgSamp[3 * i + 1], bgSamp[3 * i + 2]));
  bn.sort((a, b) => a - b);
  const tau = bn[Math.floor(bn.length * 0.97)] + 0.5;

  // ---- échantillons d'objet initiaux ----
  const inIdx: number[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (allowed[y * w + x]) inIdx.push(y * w + x);
  const dB = new Float32Array(w * h);
  for (const p of inIdx) dB[p] = nll(gB, p);
  const fgIdx = inIdx.filter((p) => dB[p] > tau && !anyMarkers[p]);
  let fgSamp: Float32Array;
  if (ctx.fgSamples && ctx.fgSamples.length >= 300) fgSamp = ctx.fgSamples;
  else if (fgIdx.length >= 150) fgSamp = collect(rgb, fgIdx, 9000, rnd);
  else {
    // repli : pixels les moins bien expliqués
    const sorted = [...inIdx].sort((a, b) => dB[b] - dB[a]).slice(0, Math.max(200, Math.floor(inIdx.length * 0.05)));
    fgSamp = collect(rgb, sorted, 4000, rnd);
  }
  if (strokeFg.length) { const s = collect(rgb, strokeFg, 3000, rnd); const m = new Float32Array(fgSamp.length + s.length); m.set(fgSamp); m.set(s, fgSamp.length); fgSamp = m; }
  let gF: GMM = fitGMM(fgSamp, 5, 8, 2);

  const prob = new Float32Array(w * h);
  const score = () => {
    for (const p of inIdx) {
      const db = dB[p], df = nll(gF, p);
      const d = db - df; // log-rapport objet/fond
      prob[p] = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, d))));
    }
  };
  score();
  // ---- itérations de type GrabCut ----
  const rounds = sil ? 1 : 2;
  for (let it = 0; it < rounds; it++) {
    const f2: number[] = [], b2: number[] = [];
    for (const p of inIdx) { if (prob[p] > 0.85) f2.push(p); else if (prob[p] < 0.05) b2.push(p); }
    if (f2.length < 150) break;
    fgSamp = ctx.fgSamples && ctx.fgSamples.length >= 300 ? fgSamp : collect(rgb, f2, 9000, rnd);
    if (strokeFg.length) { const s = collect(rgb, strokeFg, 3000, rnd); const m = new Float32Array(fgSamp.length + s.length); m.set(fgSamp); m.set(s, fgSamp.length); fgSamp = m; }
    gF = fitGMM(fgSamp, 5, 6, 2 + it);
    if (b2.length > 300) {
      const add = collect(rgb, b2, 4000, rnd);
      const m = new Float32Array(bgSamp.length + add.length); m.set(bgSamp); m.set(add, bgSamp.length);
      gB = fitGMM(m, 6, 6, 1 + it);
      for (const p of inIdx) dB[p] = nll(gB, p);
    }
    score();
  }
  // ---- lissage, seuillage, nettoyage ----
  const pb = gaussBlurF(prob, w, h, 1.0);
  let mask: Uint8Array = new Uint8Array(w * h);
  for (const p of inIdx) mask[p] = pb[p] > 0.5 ? 1 : 0;
  for (const p of strokeFg) mask[p] = 1;
  mask = open(mask, w, h, 1);
  mask = close(mask, w, h, 2);
  mask = fillSmallHoles(mask, w, h, 12);
  mask = keepLargest(mask, w, h, 0.2);
  for (const p of strokeBg) mask[p] = 0;
  for (const p of strokeFg) mask[p] = 1;
  let n = 0; for (let i = 0; i < mask.length; i++) n += mask[i];
  return { mask, prob: pb, prior, fgCount: n };
}

/** Distance signée sous-pixel (px, >0 dedans) à partir de la probabilité lissée et du masque binaire. */
export function softSignedDistance(mask: Uint8Array, prob: Float32Array, w: number, h: number): Float32Array {
  const inv = new Uint8Array(w * h);
  for (let i = 0; i < inv.length; i++) inv[i] = mask[i] ? 0 : 1;
  const dOut = edt(mask, w, h), dIn = edt(inv, w, h);
  const sd = new Float32Array(w * h);
  const SLOPE = 0.4; // pente de la probabilité lissée (σ=1 px) au bord : 1/(σ√2π)
  for (let i = 0; i < sd.length; i++) {
    const hard = mask[i] ? dIn[i] - 0.5 : -(dOut[i] - 0.5);
    const p = prob[i];
    if (p > 0.1 && p < 0.9 && Math.abs(hard) < 2.5) sd[i] = (p - 0.5) / SLOPE;
    else sd[i] = mask[i] ? Math.max(hard, 1.28) : Math.min(hard, -1.28);
  }
  return sd;
}

export { erode };
