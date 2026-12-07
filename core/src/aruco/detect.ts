import { GrayImage, downsampleGray, integralImage, sampleBilinear } from '../image/gray';
import { Dictionary, matchCode } from './dictionary';
import { findHomography, applyHomography } from '../camera/homography';

export interface DetectedMarker {
  id: number;
  /** coins en pixels (plein-résolution), ordre canonique : HG, HD, BD, BG du repère tel qu'imprimé */
  corners: Float64Array;
  bitErrors: number;
  /** contraste (niveaux de gris) entre blanc et noir du repère */
  contrast: number;
  /** côté moyen en pixels */
  sizePx: number;
}
export interface DetectOptions {
  maxSide?: number;          // côté max pour la recherche de quadrilatères (défaut 1600)
  windows?: number[];        // tailles de fenêtre du seuillage adaptatif (px, au niveau de travail)
  thresholdConst?: number;   // C du seuillage adaptatif
  minSidePx?: number;        // côté min d'un repère (px, niveau de travail)
  refine?: boolean;          // affinage sous-pixel par ajustement de droites
  /** nombre de bits d'erreur toléré (défaut : correction max du dictionnaire) */
  maxBitErrors?: number;
}

const DX = [1, 1, 0, -1, -1, -1, 0, 1];
const DY = [0, 1, 1, 1, 0, -1, -1, -1];
const DIR_OF = (dx: number, dy: number) => { for (let i = 0; i < 8; i++) if (DX[i] === dx && DY[i] === dy) return i; return 0; };

/** Seuillage adaptatif (moyenne locale) → masque 1 = sombre. */
function adaptiveThreshold(img: GrayImage, I: Uint32Array, win: number, C: number): Uint8Array {
  const { width: w, height: h, data } = img;
  const W = w + 1, r = win >> 1;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const s = I[y1 * W + x1] - I[y0 * W + x1] - I[y1 * W + x0] + I[y0 * W + x0];
      const n = (x1 - x0) * (y1 - y0);
      out[y * w + x] = data[y * w + x] * n < s - C * n ? 1 : 0;
    }
  }
  return out;
}

interface Comp { minx: number; maxx: number; miny: number; maxy: number; count: number; sx: number; sy: number }

/** Étiquetage en composantes connexes (8-connexité) ; retourne labels et statistiques. */
function labelComponents(mask: Uint8Array, w: number, h: number): { labels: Int32Array; comps: Comp[] } {
  const labels = new Int32Array(w * h);
  const parent: number[] = [0];
  const find = (a: number) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  let next = 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      let l = 0;
      const cand = [x > 0 ? labels[i - 1] : 0, y > 0 ? (x > 0 ? labels[i - w - 1] : 0) : 0, y > 0 ? labels[i - w] : 0, y > 0 && x < w - 1 ? labels[i - w + 1] : 0];
      for (const c of cand) {
        if (!c) continue;
        if (!l) l = c;
        else { const a = find(l), b = find(c); if (a !== b) { if (a < b) parent[b] = a; else parent[a] = b; } }
      }
      if (!l) { l = next++; parent.push(l); }
      labels[i] = l;
    }
  }
  const remap = new Int32Array(next);
  const comps: Comp[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const l0 = labels[i];
      if (!l0) continue;
      const r = find(l0);
      let id = remap[r];
      if (!id) { comps.push({ minx: x, maxx: x, miny: y, maxy: y, count: 0, sx: x, sy: y }); id = remap[r] = comps.length; }
      labels[i] = id;
      const c = comps[id - 1];
      c.count++;
      if (x < c.minx) c.minx = x; if (x > c.maxx) c.maxx = x; if (y > c.maxy) c.maxy = y;
    }
  }
  return { labels, comps };
}

/** Suivi de contour extérieur (voisinage de Moore) à partir du premier pixel (balayage ligne). */
function traceContour(mask: Uint8Array, w: number, h: number, sx: number, sy: number, maxLen: number): Int32Array {
  const pts: number[] = [sx, sy];
  let bx = sx, by = sy;
  let d = 4; // le « retour » est à l'ouest du premier pixel
  let firstE = -1;
  for (let step = 0; step < maxLen; step++) {
    let e = -1;
    for (let k = 1; k <= 8; k++) {
      const dir = (d + k) & 7;
      const nx = bx + DX[dir], ny = by + DY[dir];
      if (nx >= 0 && ny >= 0 && nx < w && ny < h && mask[ny * w + nx]) { e = dir; break; }
    }
    if (e < 0) break; // pixel isolé
    if (bx === sx && by === sy) { if (firstE < 0) firstE = e; else if (e === firstE) break; }
    const px = bx + DX[(e + 7) & 7], py = by + DY[(e + 7) & 7];
    bx += DX[e]; by += DY[e];
    d = DIR_OF(px - bx, py - by);
    pts.push(bx, by);
  }
  return Int32Array.from(pts);
}

function approxPolyClosed(pts: Int32Array, eps: number): number[] {
  const n = pts.length / 2;
  if (n < 4) return [];
  // sommets de départ : le plus éloigné du point 0, puis le plus éloigné de celui-là
  let a = 0, best = -1;
  for (let i = 0; i < n; i++) { const d = (pts[2 * i] - pts[0]) ** 2 + (pts[2 * i + 1] - pts[1]) ** 2; if (d > best) { best = d; a = i; } }
  let b = 0; best = -1;
  for (let i = 0; i < n; i++) { const d = (pts[2 * i] - pts[2 * a]) ** 2 + (pts[2 * i + 1] - pts[2 * a + 1]) ** 2; if (d > best) { best = d; b = i; } }
  const keep = new Uint8Array(n);
  keep[a] = keep[b] = 1;
  const rec = (i0: number, i1: number) => {
    // points strictement entre i0 et i1 (indices circulaires)
    const len = ((i1 - i0 + n) % n);
    if (len < 2) return;
    const x0 = pts[2 * i0], y0 = pts[2 * i0 + 1], x1 = pts[2 * i1], y1 = pts[2 * i1 + 1];
    const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy) || 1;
    let md = -1, mi = -1;
    for (let k = 1; k < len; k++) {
      const i = (i0 + k) % n;
      const dist = Math.abs((pts[2 * i] - x0) * dy - (pts[2 * i + 1] - y0) * dx) / L;
      if (dist > md) { md = dist; mi = i; }
    }
    if (md > eps) { keep[mi] = 1; rec(i0, mi); rec(mi, i1); }
  };
  rec(a, b); rec(b, a);
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[2 * i], pts[2 * i + 1]);
  return out;
}

function signedArea(q: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < 4; i++) { const j = (i + 1) & 3; s += q[2 * i] * q[2 * j + 1] - q[2 * j] * q[2 * i + 1]; }
  return s / 2;
}
function isConvexQuad(q: ArrayLike<number>): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = i, b = (i + 1) & 3, c = (i + 2) & 3;
    const cr = (q[2 * b] - q[2 * a]) * (q[2 * c + 1] - q[2 * b + 1]) - (q[2 * b + 1] - q[2 * a + 1]) * (q[2 * c] - q[2 * b]);
    const s = Math.sign(cr);
    if (s === 0) return false;
    if (sign === 0) sign = s; else if (s !== sign) return false;
  }
  return true;
}

/** Affinage sous-pixel d'un quadrilatère par ajustement de droites sur les contours (image plein-résolution). */
export function refineQuadLines(img: GrayImage, q: Float64Array): Float64Array | null {
  const lines: { px: number; py: number; dx: number; dy: number }[] = [];
  let cx = 0, cy = 0;
  for (let i = 0; i < 4; i++) { cx += q[2 * i] / 4; cy += q[2 * i + 1] / 4; }
  for (let s = 0; s < 4; s++) {
    const ax = q[2 * s], ay = q[2 * s + 1], bx = q[2 * ((s + 1) & 3)], by = q[2 * ((s + 1) & 3) + 1];
    const L = Math.hypot(bx - ax, by - ay);
    if (L < 6) return null;
    const ux = (bx - ax) / L, uy = (by - ay) / L;
    let nx = -uy, ny = ux;
    const mx = (ax + bx) / 2, my = (ay + by) / 2;
    if ((cx - mx) * nx + (cy - my) * ny < 0) { nx = -nx; ny = -ny; } // normale vers l'intérieur
    const nS = Math.max(6, Math.min(40, Math.round(L / 2.5)));
    const range = Math.max(1.6, Math.min(0.12 * L, 6));
    const step = 0.25;
    const m = Math.floor(range / step);
    const pts: number[] = [];
    for (let k = 0; k < nS; k++) {
      const t = 0.14 + 0.72 * (k + 0.5) / nS;
      const px = ax + (bx - ax) * t, py = ay + (by - ay) * t;
      // profil le long de la normale (extérieur → intérieur), moyenné sur 3 points tangents
      const prof = new Float64Array(2 * m + 1);
      for (let j = -m; j <= m; j++) {
        let v = 0;
        for (let tt = -1; tt <= 1; tt++) v += sampleBilinear(img, px + nx * j * step + ux * tt * 0.7, py + ny * j * step + uy * tt * 0.7);
        prof[j + m] = v / 3;
      }
      // dérivée (différence centrée sur ±0.5 px) ; transition clair → sombre = minimum
      const g = Math.max(1, Math.round(0.5 / step));
      const D = new Float64Array(prof.length);
      for (let j = g; j < prof.length - g; j++) D[j] = prof[j + g] - prof[j - g];
      let bi = -1, bv = 0;
      for (let j = g + 1; j < prof.length - g - 1; j++) if (D[j] < bv) { bv = D[j]; bi = j; }
      if (bi < 0 || -bv < 12) continue;
      const denom = D[bi - 1] - 2 * D[bi] + D[bi + 1];
      let off = 0;
      if (Math.abs(denom) > 1e-9) off = 0.5 * (D[bi - 1] - D[bi + 1]) / denom;
      if (!isFinite(off) || Math.abs(off) > 1) off = 0;
      const s0 = (bi - m + off) * step;
      pts.push(px + nx * s0, py + ny * s0);
    }
    if (pts.length < 10) return null;
    // ajustement de droite orthogonal robuste
    let idx = Array.from({ length: pts.length / 2 }, (_, i) => i);
    let line = { px: 0, py: 0, dx: ux, dy: uy };
    for (let it = 0; it < 3; it++) {
      let mxx = 0, myy = 0;
      for (const i of idx) { mxx += pts[2 * i]; myy += pts[2 * i + 1]; }
      mxx /= idx.length; myy /= idx.length;
      let sxx = 0, syy = 0, sxy = 0;
      for (const i of idx) { const a = pts[2 * i] - mxx, b = pts[2 * i + 1] - myy; sxx += a * a; syy += b * b; sxy += a * b; }
      const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      line = { px: mxx, py: myy, dx: Math.cos(th), dy: Math.sin(th) };
      const res = idx.map((i) => Math.abs((pts[2 * i] - mxx) * -line.dy + (pts[2 * i + 1] - myy) * line.dx));
      const sorted = [...res].sort((a, b) => a - b);
      const med = sorted[sorted.length >> 1];
      const thr = Math.max(0.35, 3 * med);
      const nidx = idx.filter((_, k) => res[k] <= thr);
      if (nidx.length < 8 || nidx.length === idx.length) break;
      idx = nidx;
    }
    lines.push(line);
  }
  const out = new Float64Array(8);
  for (let i = 0; i < 4; i++) {
    const l1 = lines[(i + 3) & 3], l2 = lines[i];
    const det = l1.dx * -l2.dy - l1.dy * -l2.dx;
    if (Math.abs(det) < 1e-6) return null;
    const rx = l2.px - l1.px, ry = l2.py - l1.py;
    const t = (rx * -l2.dy - ry * -l2.dx) / det;
    out[2 * i] = l1.px + t * l1.dx; out[2 * i + 1] = l1.py + t * l1.dy;
    if (Math.hypot(out[2 * i] - q[2 * i], out[2 * i + 1] - q[2 * i + 1]) > 5 + 0.1 * Math.hypot(q[0] - q[4], q[1] - q[5])) return null;
  }
  return out;
}

function otsu(vals: number[]): number {
  const hist = new Float64Array(256);
  for (const v of vals) hist[Math.max(0, Math.min(255, Math.round(v)))]++;
  const total = vals.length;
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sb = 0, wb = 0, best = -1, th = 128;
  for (let t = 0; t < 256; t++) {
    wb += hist[t]; if (!wb) continue;
    const wf = total - wb; if (!wf) break;
    sb += t * hist[t];
    const mb = sb / wb, mf = (sum - sb) / wf;
    const v = wb * wf * (mb - mf) * (mb - mf);
    if (v > best) { best = v; th = t; }
  }
  return th + 0.5;
}

/** Décode une grille de (n+2)² cellules échantillonnée à partir d'un quad (image plein-résolution). */
function decodeQuad(img: GrayImage, q: Float64Array, dict: Dictionary, maxErr: number):
  { id: number; rotation: number; errors: number; contrast: number } | null {
  const n = dict.bits, N = n + 2;
  const src = new Float64Array([0, 0, N, 0, N, N, 0, N]);
  const H = findHomography(src, q);
  if (!H) return null;
  const vals: number[] = [];
  // sous-échantillonnage 3×3 dans la partie centrale (60 %) de la cellule
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    let s = 0;
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
      const [x, y] = applyHomography(H, c + 0.2 + 0.3 * b, r + 0.2 + 0.3 * a);
      s += sampleBilinear(img, x, y);
    }
    vals.push(s / 9);
  }
  const th = otsu(vals);
  let mb = 0, nb = 0, mw = 0, nw = 0;
  for (const v of vals) if (v < th) { mb += v; nb++; } else { mw += v; nw++; }
  if (!nb || !nw) return null;
  const contrast = mw / nw - mb / nb;
  if (contrast < 25) return null;
  // bordure noire
  let badBorder = 0, nBorder = 0;
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    if (r === 0 || c === 0 || r === N - 1 || c === N - 1) { nBorder++; if (vals[r * N + c] >= th) badBorder++; }
  }
  if (badBorder > Math.floor(nBorder * 0.12)) return null;
  let code = 0;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (vals[(r + 1) * N + c + 1] >= th) code |= 1 << (r * n + c);
  const m = matchCode(dict, code >>> 0, maxErr);
  if (!m) return null;
  return { ...m, contrast };
}

/** Détecte les repères ArUco d'une image en niveaux de gris. */
export function detectMarkers(imgFull: GrayImage, dict: Dictionary, opts: DetectOptions = {}): DetectedMarker[] {
  const maxSide = opts.maxSide ?? 1600;
  const f = Math.max(1, Math.ceil(Math.max(imgFull.width, imgFull.height) / maxSide));
  const img = f > 1 ? downsampleGray(imgFull, f) : imgFull;
  const w = img.width, h = img.height;
  const I = integralImage(img);
  const baseWin = Math.max(5, Math.round(Math.max(w, h) / 120) | 1);
  const windows = opts.windows ?? [baseWin, baseWin * 2 + 1, baseWin * 4 + 1].map((v) => v | 1);
  const C = opts.thresholdConst ?? 7;
  const minSide = opts.minSidePx ?? 10;
  const maxErr = opts.maxBitErrors ?? dict.maxCorrection;
  const found = new Map<number, DetectedMarker[]>();

  for (const win of windows) {
    const mask = adaptiveThreshold(img, I, win, C);
    const { comps } = labelComponents(mask, w, h);
    for (const c of comps) {
      const bw = c.maxx - c.minx + 1, bh = c.maxy - c.miny + 1;
      if (bw < minSide || bh < minSide || bw > w * 0.95 || bh > h * 0.95) continue;
      if (c.count < minSide * minSide * 0.25) continue;
      const ar = bw / bh;
      if (ar > 3 || ar < 1 / 3) continue;
      // premier pixel (raster) du composant : minimum de y puis x
      let sx = -1;
      for (let x = c.minx; x <= c.maxx; x++) if (mask[c.miny * w + x]) { sx = x; break; }
      if (sx < 0) continue;
      const contour = traceContour(mask, w, h, sx, c.miny, 8 * (bw + bh) + 64);
      const per = contour.length / 2;
      if (per < minSide * 3) continue;
      const poly = approxPolyClosed(contour, Math.max(1.2, 0.035 * per / 4 * 1.0 + 0.5));
      if (poly.length !== 8) continue;
      const q = new Float64Array(poly);
      if (!isConvexQuad(q)) continue;
      let area = signedArea(q);
      if (Math.abs(area) < minSide * minSide * 0.8) continue;
      // ordre horaire en coordonnées image (y vers le bas) ⇒ aire > 0
      if (area < 0) {
        for (let i = 0; i < 2; i++) { const j = 3 - i; for (let k = 0; k < 2; k++) { const t = q[2 * i + k]; q[2 * i + k] = q[2 * j + k]; q[2 * j + k] = t; } }
        area = -area;
      }
      // côtés comparables
      let mn = 1e9, mx = 0;
      for (let i = 0; i < 4; i++) { const j = (i + 1) & 3; const L = Math.hypot(q[2 * i] - q[2 * j], q[2 * i + 1] - q[2 * j + 1]); mn = Math.min(mn, L); mx = Math.max(mx, L); }
      if (mn < minSide * 0.7 || mn / mx < 0.2) continue;
      // coordonnées plein-résolution (centre de pixel)
      const qf = new Float64Array(8);
      for (let i = 0; i < 8; i++) qf[i] = f > 1 ? (q[i] + 0.5) * f - 0.5 : q[i];
      // le contour passe par les centres des pixels sombres du bord ⇒ légèrement à l'intérieur : agrandir de ~0.5 px
      let gcx = 0, gcy = 0; for (let i = 0; i < 4; i++) { gcx += qf[2 * i] / 4; gcy += qf[2 * i + 1] / 4; }
      const grow = 0.5 * f;
      for (let i = 0; i < 4; i++) {
        const dx = qf[2 * i] - gcx, dy = qf[2 * i + 1] - gcy, L = Math.hypot(dx, dy) || 1;
        qf[2 * i] += dx / L * grow; qf[2 * i + 1] += dy / L * grow;
      }
      let refined: Float64Array = qf;
      if (opts.refine !== false) {
        const r = refineQuadLines(imgFull, qf);
        if (r) refined = r;
      }
      const dec = decodeQuad(imgFull, refined, dict, maxErr);
      if (!dec) continue;
      // ordre canonique : coin canonique j = quad[(j + k) % 4]
      const out = new Float64Array(8);
      for (let j = 0; j < 4; j++) { const s = (j + dec.rotation) & 3; out[2 * j] = refined[2 * s]; out[2 * j + 1] = refined[2 * s + 1]; }
      let side = 0;
      for (let i = 0; i < 4; i++) { const j = (i + 1) & 3; side += Math.hypot(out[2 * i] - out[2 * j], out[2 * i + 1] - out[2 * j + 1]) / 4; }
      const m: DetectedMarker = { id: dec.id, corners: out, bitErrors: dec.errors, contrast: dec.contrast, sizePx: side };
      const list = found.get(dec.id) ?? [];
      list.push(m);
      found.set(dec.id, list);
    }
  }
  // fusion : un même id détecté plusieurs fois → garder le meilleur (moins d'erreurs, plus grand contraste)
  const res: DetectedMarker[] = [];
  for (const list of found.values()) {
    list.sort((a, b) => a.bitErrors - b.bitErrors || b.contrast - a.contrast);
    // si doublons éloignés (> côté) → ambigu : ne garder que le plus grand si même position, sinon rejeter l'id
    const best = list[0];
    const far = list.some((m) => Math.hypot(m.corners[0] - best.corners[0], m.corners[1] - best.corners[1]) > best.sizePx * 0.5);
    if (far) continue;
    // moyenne des détections concordantes (réduit le bruit)
    res.push(best);
  }
  return res.sort((a, b) => a.id - b.id);
}
