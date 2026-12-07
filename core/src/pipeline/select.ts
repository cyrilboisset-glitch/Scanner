import type { FrameInfo } from './frames';

export interface SelectOptions { max?: number; minSharpRel?: number; minAngleDeg?: number }

const dirOf = (f: FrameInfo): [number, number, number] => {
  const c = f.center!; const n = Math.hypot(c[0], c[1], c[2]) || 1; return [c[0] / n, c[1] / n, c[2] / n];
};
const angle = (a: [number, number, number], b: [number, number, number]) => (Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI;

/** Qualité relative d'une image (0..1) : netteté, nombre de repères, erreur de reprojection. */
export function frameScore(f: FrameInfo, medianSharp: number): number {
  const s = Math.min(1.5, f.sharpness / (medianSharp || 1));
  const m = Math.min(1, f.inliers / 10);
  const e = 1 / (1 + (f.rms || 0) * 1.5);
  const b = Math.min(1, f.blurRatio / 0.7);
  return s * (0.4 + 0.6 * m) * e * (0.5 + 0.5 * b);
}

/** Sélection de ≤ max images nettes, bien réparties sur le dôme (échantillonnage du point le plus éloigné pondéré par la qualité). */
export function selectFrames(infos: FrameInfo[], o: SelectOptions = {}): number[] {
  const max = o.max ?? 60;
  const minAngle = o.minAngleDeg ?? 3;
  const cand = infos.filter((f) => f.usable && f.center);
  if (!cand.length) return [];
  const sh = cand.map((f) => f.sharpness).sort((a, b) => a - b);
  const med = sh[sh.length >> 1];
  const good = cand.filter((f) => f.sharpness >= (o.minSharpRel ?? 0.45) * med && f.blurRatio > 0.4);
  const pool = good.length >= Math.min(8, cand.length) ? good : cand;
  const scores = new Map(pool.map((f) => [f.id, frameScore(f, med)]));
  const dirs = new Map(pool.map((f) => [f.id, dirOf(f)]));
  const sel: FrameInfo[] = [];
  const first = pool.reduce((a, b) => (scores.get(a.id)! >= scores.get(b.id)! ? a : b));
  sel.push(first);
  const minD = new Map<number, number>();
  for (const f of pool) minD.set(f.id, angle(dirs.get(f.id)!, dirs.get(first.id)!));
  while (sel.length < max) {
    let best: FrameInfo | null = null, bv = -1;
    for (const f of pool) {
      const d = minD.get(f.id)!;
      if (d < minAngle) continue;
      const v = d * (0.4 + 0.6 * Math.min(1, scores.get(f.id)!));
      if (v > bv) { bv = v; best = f; }
    }
    if (!best) break;
    sel.push(best);
    for (const f of pool) minD.set(f.id, Math.min(minD.get(f.id)!, angle(dirs.get(f.id)!, dirs.get(best.id)!)));
  }
  return sel.map((f) => f.id);
}

/** Jauge de couverture en dôme : azimut (24 secteurs) × élévation (4 niveaux). */
export function domeCoverage(infos: FrameInfo[]) {
  const nAz = 24, elBins = [10, 30, 50, 65, 85];
  const cells = new Uint8Array(nAz * (elBins.length - 1));
  for (const f of infos) {
    if (!f.usable) continue;
    const a = Math.floor(f.azimuth / (360 / nAz)) % nAz;
    let e = -1;
    for (let k = 0; k < elBins.length - 1; k++) if (f.elevation >= elBins[k] && f.elevation < elBins[k + 1]) e = k;
    if (e >= 0) cells[e * nAz + a] = 1;
  }
  const perLevel = elBins.slice(0, -1).map((_, k) => { let c = 0; for (let a = 0; a < nAz; a++) c += cells[k * nAz + a]; return c / nAz; });
  const filledLevels = perLevel.filter((v) => v > 0.05).length;
  const best = Math.max(0, ...perLevel);
  // couverture globale : moyenne des 2 meilleurs niveaux d'élévation (on ne demande pas tous les niveaux)
  const sorted = [...perLevel].sort((a, b) => b - a);
  return { cells, nAz, elBins, perLevel, filledLevels, best, overall: (sorted[0] + sorted[1]) / 2 };
}
