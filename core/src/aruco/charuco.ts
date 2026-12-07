import { GrayImage, sampleBilinear } from '../image/gray';
import { Board, boardCorrespondences, markerCornersBoard } from './board';
import type { DetectedMarker } from './detect';
import { applyHomography, findHomography } from '../camera/homography';

export interface CharucoDetection {
  /** identifiants des coins d'échiquier retrouvés */
  ids: number[];
  /** positions planche (mm) [x,y,…] */
  board: Float64Array;
  /** positions image (px) [u,v,…] */
  image: Float64Array;
  markers: number;
}

/** Raffinement sous-pixel d'un coin en selle (type cornerSubPix) ; retourne null si invalide. */
export function refineSaddle(img: GrayImage, x0: number, y0: number, wh: number): [number, number] | null {
  let qx = x0, qy = y0;
  const sig2 = (wh * 0.6) ** 2;
  for (let it = 0; it < 25; it++) {
    let a = 0, b = 0, c = 0, bx = 0, by = 0;
    for (let j = -wh; j <= wh; j++) for (let i = -wh; i <= wh; i++) {
      const px = qx + i, py = qy + j;
      const gx = (sampleBilinear(img, px + 1, py) - sampleBilinear(img, px - 1, py)) * 0.5;
      const gy = (sampleBilinear(img, px, py + 1) - sampleBilinear(img, px, py - 1)) * 0.5;
      const w = Math.exp(-(i * i + j * j) / (2 * sig2));
      const xx = w * gx * gx, xy = w * gx * gy, yy = w * gy * gy;
      a += xx; b += xy; c += yy;
      bx += xx * px + xy * py; by += xy * px + yy * py;
    }
    const det = a * c - b * b;
    if (Math.abs(det) < 1e-9) return null;
    const nx = (c * bx - b * by) / det, ny = (a * by - b * bx) / det;
    const d = Math.hypot(nx - qx, ny - qy);
    qx = nx; qy = ny;
    if (d < 0.004) break;
    if (d > wh) return null;
  }
  // vérification de selle : quadrants opposés semblables, adjacents différents
  const r = wh * 0.7;
  const s = (dx: number, dy: number) => sampleBilinear(img, qx + dx * r, qy + dy * r);
  const q1 = s(1, 1), q2 = s(-1, 1), q3 = s(-1, -1), q4 = s(1, -1);
  const diag = Math.abs((q1 + q3) / 2 - (q2 + q4) / 2);
  const within = Math.max(Math.abs(q1 - q3), Math.abs(q2 - q4));
  if (diag < 25 || within > diag * 0.6) return null;
  return [qx, qy];
}

/** Interpole les coins d'échiquier ChArUco à partir des repères détectés. */
export function interpolateCharuco(img: GrayImage, board: Board, markers: DetectedMarker[]): CharucoDetection {
  const ch = board.charuco;
  const empty: CharucoDetection = { ids: [], board: new Float64Array(0), image: new Float64Array(0), markers: markers.length };
  if (!ch || markers.length < 2) return empty;
  const byId = new Map(board.markers.map((m) => [m.id, m]));
  const used = markers.filter((m) => byId.has(m.id));
  if (used.length < 2) return empty;
  const mcenter = used.map((m) => { const m0 = byId.get(m.id)!; return { m, bx: m0.cx, by: m0.cy, bc: markerCornersBoard(m0) }; });
  const ids: number[] = [], bp: number[] = [], ip: number[] = [];
  for (const c of ch.corners) {
    const near = mcenter
      .map((e) => ({ e, d: Math.hypot(e.bx - c.x, e.by - c.y) }))
      .filter((o) => o.d < ch.square * 2.3)
      .sort((a, b) => a.d - b.d)
      .slice(0, 5);
    if (near.length < 2) continue;
    const src: number[] = [], dst: number[] = [];
    for (const o of near) for (let k = 0; k < 4; k++) { src.push(o.e.bc[2 * k], o.e.bc[2 * k + 1]); dst.push(o.e.m.corners[2 * k], o.e.m.corners[2 * k + 1]); }
    const H = findHomography(src, dst);
    if (!H) continue;
    const [px, py] = applyHomography(H, c.x, c.y);
    // échelle locale (px par mm)
    const [ux, uy] = applyHomography(H, c.x + 1, c.y), [vx, vy] = applyHomography(H, c.x, c.y + 1);
    const pxPerMm = Math.sqrt(Math.abs((ux - px) * (vy - py) - (uy - py) * (vx - px)));
    const wh = Math.max(3, Math.min(12, Math.floor((ch.square - ch.markerSize) / 2 * 0.9 * pxPerMm)));
    if (px < wh + 2 || py < wh + 2 || px > img.width - wh - 3 || py > img.height - wh - 3) continue;
    const r = refineSaddle(img, px, py, wh);
    if (!r) continue;
    if (Math.hypot(r[0] - px, r[1] - py) > Math.max(2.5, wh * 0.6)) continue;
    ids.push(c.id); bp.push(c.x, c.y); ip.push(r[0], r[1]);
  }
  return { ids, board: Float64Array.from(bp), image: Float64Array.from(ip), markers: used.length };
}

export { boardCorrespondences };
