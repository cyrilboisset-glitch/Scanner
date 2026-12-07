import type { Board } from '../aruco/board';
import type { Intrinsics } from '../camera/model';
import { compactMesh, fillHoles, largestComponent, meshHealth, MeshHealth, taubinSmooth, weldMesh } from '../mesh/clean';
import type { TriMesh } from '../mesh/mesh';
import { boundingBox } from '../mesh/mesh';
import { simplifyMesh, manifoldReady } from '../mesh/ops';
import { marchingTetrahedra } from '../recon/marching';
import { photometricRefine, PhotoStats } from '../recon/photo';
import { InputView, ReconParams, reconstructHull, ReconOutput } from './reconstruct';

export interface ScanOptions extends ReconParams {
  photometric?: boolean;
  smoothIterations?: number;      // Taubin (défaut 6)
  simplifyTolMm?: number;         // décimation (défaut 0.04 mm ; 0 = aucune)
  /** facteur d'échelle d'impression mesuré (taille mesurée / 50 mm) */
  printScale?: number;
}
export interface ScanResult {
  mesh: TriMesh;
  raw: ReconOutput;
  health: MeshHealth;
  dims: [number, number, number];
  photo?: PhotoStats;
  log: string[];
  timings: Record<string, number>;
}

/** Nettoyage d'un maillage issu du marching tetrahedra (ou importé) : plus grande composante, trous, lissage, décimation. */
export function cleanMesh(m0: TriMesh, o: { smooth?: number; simplifyTol?: number; weld?: boolean } = {}, log: string[] = []): TriMesh {
  let m = o.weld ? weldMesh(m0, 1e-4) : m0;
  const lc = largestComponent(m);
  if (lc.removed) log.push(`${lc.removed} fragment(s) isolé(s) supprimé(s).`);
  m = lc.mesh;
  const fh = fillHoles(m);
  if (fh.filled) log.push(`${fh.filled} trou(s) bouché(s).`);
  m = compactMesh(fh.mesh);
  if ((o.smooth ?? 6) > 0) m = taubinSmooth(m, o.smooth ?? 6);
  const tol = o.simplifyTol ?? 0.04;
  if (tol > 0 && manifoldReady()) {
    try { const n0 = m.indices.length / 3; m = simplifyMesh(m, tol); log.push(`Décimation : ${n0} → ${m.indices.length / 3} triangles (écart ≤ ${tol} mm).`); }
    catch (e) { log.push('Décimation ignorée : ' + (e as Error).message); }
  }
  return m;
}

export function scanFromViews(views: InputView[], K: Intrinsics, board: Board, o: ScanOptions = {}): ScanResult {
  const log: string[] = [];
  const raw = reconstructHull(views, K, board, o);
  let mesh = raw.mesh;
  let photo: PhotoStats | undefined;
  const timings = { ...raw.stats.timings };
  if (o.photometric) {
    const ph = photometricRefine(raw.field, raw.grid, raw.views, { onProgress: o.onProgress, cancelled: o.cancelled });
    photo = ph.stats; timings.photometrie = ph.stats.timeMs;
    mesh = marchingTetrahedra(ph.field, raw.grid);
    log.push(`Raffinement photométrique : ${ph.stats.confidentPixels}/${ph.stats.totalPixels} pixels fiables, ${ph.stats.carvedVoxels} voxels retirés.`);
  }
  const t = Date.now();
  mesh = cleanMesh(mesh, { smooth: o.smoothIterations, simplifyTol: o.simplifyTolMm }, log);
  timings.nettoyage = Date.now() - t;
  if (o.printScale && Math.abs(o.printScale - 1) > 1e-6) {
    const s = 1 / o.printScale;
    const p = new Float32Array(mesh.positions); for (let i = 0; i < p.length; i++) p[i] *= s;
    mesh = { positions: p, indices: mesh.indices };
    log.push(`Échelle d'impression de la planche corrigée (×${s.toFixed(4)}).`);
  }
  const bb = boundingBox(mesh);
  return { mesh, raw, health: meshHealth(mesh), dims: [bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]], photo, log, timings };
}
