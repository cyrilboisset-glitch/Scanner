import { Dictionary, getDictionary, markerGrid } from './dictionary';
import type { DetectedMarker } from './detect';

/** Repère imprimé : centre (mm, repère planche, Y vers le haut de la page), côté, rotation anti-horaire (rad). */
export interface BoardMarker { id: number; cx: number; cy: number; size: number; angle: number }
export type BoardKind = 'ring' | 'a4' | 'charuco';
export interface ChArUcoLayout {
  cols: number; rows: number; square: number; markerSize: number;
  corners: { id: number; x: number; y: number }[];
}
export interface Board {
  kind: BoardKind;
  name: string;
  bits: 4 | 5;
  markers: BoardMarker[];
  paper: { shape: 'disc'; radius: number } | { shape: 'rect'; width: number; height: number };
  /** zone libre prévue pour poser l'objet (dans le plan, centrée sur l'origine) */
  zone: { shape: 'disc'; radius: number } | { shape: 'rect'; hx: number; hy: number };
  charuco?: ChArUcoLayout;
}

export interface RingOptions { count?: number; ringRadius?: number; markerSize?: number; discRadius?: number; zoneRadius?: number }

/** Planche podium : anneau de repères (défaut : 16 repères de 14 mm, rayon d'anneau 60 mm, disque Ø150). */
export function makeRingBoard(o: RingOptions = {}): Board {
  const count = o.count ?? 16, R = o.ringRadius ?? 60, s = o.markerSize ?? 14;
  const markers: BoardMarker[] = [];
  for (let i = 0; i < count; i++) {
    const th = (2 * Math.PI * i) / count;
    markers.push({ id: i, cx: R * Math.cos(th), cy: R * Math.sin(th), size: s, angle: th - Math.PI / 2 });
  }
  const inner = Math.hypot(R - s / 2, s / 2);
  return {
    kind: 'ring', name: `Podium Ø${(o.discRadius ?? 75) * 2} mm`, bits: 4, markers,
    paper: { shape: 'disc', radius: o.discRadius ?? 75 },
    zone: { shape: 'disc', radius: o.zoneRadius ?? Math.floor(inner - 2) },
  };
}

/** Planche A4 (portrait) : cadre de repères 5×5 de 20 mm autour d'une grande zone libre. */
export function makeA4Board(): Board {
  const W = 210, H = 297, margin = 8, s = 20, pitch = 29;
  const hx = W / 2 - margin - s / 2, hy = H / 2 - margin - s / 2;
  const nx = Math.round((2 * hx) / pitch), ny = Math.round((2 * hy) / pitch);
  const markers: BoardMarker[] = [];
  let id = 0;
  const push = (x: number, y: number) => markers.push({ id: id++, cx: x, cy: y, size: s, angle: 0 });
  for (let i = 0; i <= nx; i++) push(-hx + (2 * hx * i) / nx, hy);          // haut
  for (let j = 1; j <= ny; j++) push(hx, hy - (2 * hy * j) / ny);            // droite
  for (let i = nx - 1; i >= 0; i--) push(-hx + (2 * hx * i) / nx, -hy);      // bas
  for (let j = ny - 1; j >= 1; j--) push(-hx, -hy + (2 * hy * j) / ny);      // gauche
  return {
    kind: 'a4', name: 'A4 grande zone', bits: 5, markers,
    paper: { shape: 'rect', width: W, height: H },
    zone: { shape: 'rect', hx: hx - s / 2 - 5, hy: hy - s / 2 - 5 },
  };
}

/** Planche ChArUco A4 portrait (7×10 cases de 25 mm, repères 5×5 de 18 mm dans les cases blanches). */
export function makeCharucoBoard(cols = 7, rows = 10, square = 25, markerSize = 18): Board {
  const markers: BoardMarker[] = [];
  let id = 0;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if ((c + r) % 2 === 0) continue; // cases noires
    markers.push({ id: id++, cx: (c - (cols - 1) / 2) * square, cy: ((rows - 1) / 2 - r) * square, size: markerSize, angle: 0 });
  }
  const corners: ChArUcoLayout['corners'] = [];
  for (let j = 1; j < rows; j++) for (let i = 1; i < cols; i++)
    corners.push({ id: (j - 1) * (cols - 1) + (i - 1), x: (i - cols / 2) * square, y: (rows / 2 - j) * square });
  return {
    kind: 'charuco', name: `ChArUco ${cols}×${rows}`, bits: 5, markers,
    paper: { shape: 'rect', width: 210, height: 297 },
    zone: { shape: 'rect', hx: 0, hy: 0 },
    charuco: { cols, rows, square, markerSize, corners },
  };
}

export function getBoard(kind: BoardKind): Board {
  return kind === 'ring' ? makeRingBoard() : kind === 'a4' ? makeA4Board() : makeCharucoBoard();
}

/** Coins d'un repère dans le repère planche, ordre canonique HG, HD, BD, BG (Y vers le haut). */
export function markerCornersBoard(m: BoardMarker): Float64Array {
  const h = m.size / 2, c = Math.cos(m.angle), s = Math.sin(m.angle);
  const loc = [-h, h, h, h, h, -h, -h, -h];
  const out = new Float64Array(8);
  for (let i = 0; i < 4; i++) {
    out[2 * i] = m.cx + c * loc[2 * i] - s * loc[2 * i + 1];
    out[2 * i + 1] = m.cy + s * loc[2 * i] + c * loc[2 * i + 1];
  }
  return out;
}

/** Associe des détections à la planche : tableaux planche/image pour le PnP. */
export function boardCorrespondences(board: Board, dets: DetectedMarker[]) {
  const byId = new Map(board.markers.map((m) => [m.id, m]));
  const bp: number[] = [], ip: number[] = [], grp: number[] = [];
  let n = 0;
  for (const d of dets) {
    const m = byId.get(d.id);
    if (!m) continue;
    const bc = markerCornersBoard(m);
    for (let k = 0; k < 8; k++) { bp.push(bc[k]); ip.push(d.corners[k]); }
    for (let k = 0; k < 4; k++) grp.push(d.id);
    n++;
  }
  return { board: Float64Array.from(bp), image: Float64Array.from(ip), group: Int32Array.from(grp), markers: n };
}

/** Quadrilatères noirs (8 nombres, mm, repère planche) de l'impression : cellules des repères + cases noires ChArUco. */
export function boardBlackQuads(board: Board, dict: Dictionary = getDictionary(board.bits)): number[][] {
  const quads: number[][] = [];
  const N = dict.bits + 2;
  for (const m of board.markers) {
    const g = markerGrid(dict, m.id);
    const cell = m.size / N, c = Math.cos(m.angle), s = Math.sin(m.angle);
    const tr = (lx: number, ly: number) => [m.cx + c * lx - s * ly, m.cy + s * lx + c * ly];
    // regroupe les cellules noires d'une même ligne en segments (moins d'opérateurs PDF)
    for (let r = 0; r < N; r++) {
      let c0 = -1;
      for (let cc = 0; cc <= N; cc++) {
        const black = cc < N && !g[r * N + cc];
        if (black && c0 < 0) c0 = cc;
        if (!black && c0 >= 0) {
          const x0 = -m.size / 2 + c0 * cell, x1 = -m.size / 2 + cc * cell;
          const y1 = m.size / 2 - r * cell, y0 = y1 - cell;
          quads.push([...tr(x0, y1), ...tr(x1, y1), ...tr(x1, y0), ...tr(x0, y0)]);
          c0 = -1;
        }
      }
    }
  }
  if (board.charuco) {
    const { cols, rows, square } = board.charuco;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if ((c + r) % 2 === 0) {
      const x0 = (c - cols / 2) * square, y1 = (rows / 2 - r) * square;
      quads.push([x0, y1, x0 + square, y1, x0 + square, y1 - square, x0, y1 - square]);
    }
  }
  return quads;
}

/**
 * Luminance (0 noir … 1 blanc) de la planche imprimée au point (x,y) en mm, hors papier = null.
 * Utilisé par le rendu synthétique. Les repères tournés sont évalués en repère local.
 */
export function makeBoardSampler(board: Board, dict: Dictionary = getDictionary(board.bits)) {
  const N = dict.bits + 2;
  const grids = new Map<number, Uint8Array>();
  for (const m of board.markers) grids.set(m.id, markerGrid(dict, m.id));
  const ms = board.markers.map((m) => ({ m, c: Math.cos(m.angle), s: Math.sin(m.angle), r2: (m.size * 0.75) ** 2, g: grids.get(m.id)! }));
  const ch = board.charuco;
  return (x: number, y: number): number | null => {
    if (board.paper.shape === 'disc') { if (x * x + y * y > board.paper.radius ** 2) return null; }
    else if (Math.abs(x) > board.paper.width / 2 || Math.abs(y) > board.paper.height / 2) return null;
    for (const e of ms) {
      const dx = x - e.m.cx, dy = y - e.m.cy;
      if (dx * dx + dy * dy > e.r2) continue;
      const lx = e.c * dx + e.s * dy, ly = -e.s * dx + e.c * dy;
      const h = e.m.size / 2;
      if (Math.abs(lx) <= h && Math.abs(ly) <= h) {
        const col = Math.min(N - 1, Math.floor(((lx + h) / e.m.size) * N));
        const row = Math.min(N - 1, Math.floor(((h - ly) / e.m.size) * N));
        return e.g[row * N + col] ? 1 : 0;
      }
    }
    if (ch) {
      const c = Math.floor(x / ch.square + ch.cols / 2), r = Math.floor(ch.rows / 2 - y / ch.square);
      if (c >= 0 && c < ch.cols && r >= 0 && r < ch.rows && (c + r) % 2 === 0) return 0;
    }
    return 1;
  };
}
