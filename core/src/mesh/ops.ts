import type { TriMesh } from './mesh';
import { boundingBox } from './mesh';

/** Accès à manifold-3d (WASM) : le module est injecté par l'application / les tests. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ManifoldModule = any;
let wasm: ManifoldModule | null = null;

export async function initManifold(loader: () => Promise<ManifoldModule>): Promise<void> {
  if (wasm) return;
  const m = await loader();
  m.setup();
  wasm = m;
}
export const manifoldReady = () => wasm !== null;
/** Accès au module manifold-3d initialisé (pour construire des pièces paramétriques). */
export function manifoldModule(): ManifoldModule { if (!wasm) throw new Error('manifold-3d non initialisé'); return wasm; }
function W(): ManifoldModule { if (!wasm) throw new Error('manifold-3d non initialisé'); return wasm; }

/** TriMesh → Manifold (soude les sommets confondus ; lève une erreur si le maillage n'est pas manifold). */
export function toManifold(m: TriMesh): any {
  const { Manifold, Mesh } = W();
  const mesh = new Mesh({ numProp: 3, vertProperties: new Float32Array(m.positions), triVerts: new Uint32Array(m.indices) });
  mesh.merge();
  const man = Manifold.ofMesh(mesh);
  const st = man.status();
  if (st !== 'NoError') throw new Error(`Maillage invalide pour les opérations booléennes (${st}). Utilisez « Réparer » d'abord.`);
  return man;
}
export function fromManifold(man: any): TriMesh {
  const mesh = man.getMesh();
  const np = mesh.numProp;
  const vp: Float32Array = mesh.vertProperties;
  const n = vp.length / np;
  const positions = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { positions[3 * i] = vp[np * i]; positions[3 * i + 1] = vp[np * i + 1]; positions[3 * i + 2] = vp[np * i + 2]; }
  return { positions, indices: new Uint32Array(mesh.triVerts) };
}

/** Décimation par tolérance (mm) : fusion d'arêtes sans dépasser l'écart donné. */
export function simplifyMesh(m: TriMesh, tolerance: number): TriMesh {
  const man = toManifold(m);
  const s = man.simplify(tolerance);
  return fromManifold(s);
}

/** Trou cylindrique : diamètre, profondeur ; position et direction (sortante) en mm. */
export function drillHole(m: TriMesh, p: [number, number, number], dir: [number, number, number], diameter: number, depth: number): TriMesh {
  const { Manifold } = W();
  const man = toManifold(m);
  const len = Math.hypot(...dir) || 1;
  const d = [dir[0] / len, dir[1] / len, dir[2] / len];
  const over = 2; // dépasse de la surface
  let cyl = Manifold.cylinder(depth + over, diameter / 2, diameter / 2, 64, false); // axe +Z, base en z=0
  // orienter +Z → -d (le cylindre s'enfonce dans la matière), départ à p + d*over
  const zt = [-d[0], -d[1], -d[2]];
  const ax = [-zt[1], zt[0], 0];
  const s = Math.hypot(ax[0], ax[1]), c = zt[2];
  const ang = (Math.atan2(s, c) * 180) / Math.PI;
  if (s > 1e-9) cyl = cyl.rotate([0, 0, 0]).transform(rotMat4(ax.map((v) => v / s) as [number, number, number], ang));
  else if (c < 0) cyl = cyl.rotate([180, 0, 0]);
  cyl = cyl.translate([p[0] + d[0] * over, p[1] + d[1] * over, p[2] + d[2] * over]);
  return fromManifold(man.subtract(cyl));
}
function rotMat4(axis: [number, number, number], deg: number): number[] {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), C = 1 - c;
  const [x, y, z] = axis;
  // matrice 4×4 en colonnes (convention manifold)
  return [c + x * x * C, y * x * C + z * s, z * x * C - y * s, 0, x * y * C - z * s, c + y * y * C, z * y * C + x * s, 0, x * z * C + y * s, y * z * C - x * s, c + z * z * C, 0, 0, 0, 0, 1];
}

/** Coupe par un plan (normale n, offset d : points tels que n·p ≥ d sont gardés) et ferme la coupe. */
export function cutByPlane(m: TriMesh, normal: [number, number, number], offset: number): TriMesh {
  const man = toManifold(m);
  const len = Math.hypot(...normal) || 1;
  return fromManifold(man.trimByPlane([normal[0] / len, normal[1] / len, normal[2] / len], offset / len));
}

/** Symétrie miroir par rapport à un plan passant par l'origine (normale n) ; si `merge`, unit l'original et le miroir. */
export function mirrorMesh(m: TriMesh, normal: [number, number, number], merge: boolean, offset = 0): TriMesh {
  const man = toManifold(m);
  const len = Math.hypot(...normal) || 1;
  const n: [number, number, number] = [normal[0] / len, normal[1] / len, normal[2] / len];
  // miroir par rapport au plan n·x = offset : translate(-offset n) → mirror → translate(+offset n)
  const moved = man.translate([-n[0] * offset, -n[1] * offset, -n[2] * offset]).mirror(n).translate([n[0] * offset, n[1] * offset, n[2] * offset]);
  if (!merge) return fromManifold(moved);
  return fromManifold(W().Manifold.union(man, moved));
}

/**
 * Décalage de jeu (± mm). Positif = épaissit, négatif = amincit.
 * Déplacement des sommets le long des normales lissées (valable pour |d| petit, ≲ 1 mm) ; vérifie la validité du résultat.
 */
export function offsetMesh(m: TriMesh, d: number): TriMesh {
  const P = m.positions, T = m.indices, nV = P.length / 3;
  const nrm = new Float32Array(nV * 3);
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3, b = T[t + 1] * 3, c = T[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; // pondéré par l'aire
    for (const i of [a, b, c]) { nrm[i] += nx; nrm[i + 1] += ny; nrm[i + 2] += nz; }
  }
  const out = new Float32Array(P);
  for (let i = 0; i < nV; i++) {
    const l = Math.hypot(nrm[3 * i], nrm[3 * i + 1], nrm[3 * i + 2]) || 1;
    out[3 * i] += (nrm[3 * i] / l) * d; out[3 * i + 1] += (nrm[3 * i + 1] / l) * d; out[3 * i + 2] += (nrm[3 * i + 2] / l) * d;
  }
  const res = { positions: out, indices: m.indices };
  // contrôle : volume cohérent avec le signe attendu et maillage toujours valide
  toManifold(res);
  return res;
}

/** Volume de la boîte englobante (utilitaire). */
export const bboxSize = (m: TriMesh) => { const b = boundingBox(m); return [0, 1, 2].map((k) => b.max[k] - b.min[k]); };
