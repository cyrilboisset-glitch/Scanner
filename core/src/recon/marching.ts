import type { TriMesh } from '../mesh/mesh';
import type { Grid } from './hull';

/**
 * Surface iso-0 d'un champ scalaire (positif = dedans) par marching tetrahedra (6 tétraèdres par cube, diagonale 0–6) :
 * la décomposition est cohérente entre cubes voisins ⇒ surface fermée et sans fissure (manifold). Sommets partagés par arête.
 */
export function marchingTetrahedra(field: Float32Array, g: Grid): TriMesh {
  const { nx, ny, nz } = g;
  const sx = 1, sy = nx, sz = nx * ny;
  const N = nx * ny * nz;
  const pos: number[] = [];
  const idx: number[] = [];
  const cache = new Map<number, number>();
  const CORNER_OFF = [0, sx, sx + sy, sy, sz, sz + sx, sz + sx + sy, sz + sy];
  const CX = [0, 1, 1, 0, 0, 1, 1, 0], CY = [0, 0, 1, 1, 0, 0, 1, 1], CZ = [0, 0, 0, 0, 1, 1, 1, 1];
  const TETS = [[0, 5, 1, 6], [0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6]];
  const val = new Float64Array(8), nodes = new Int32Array(8);
  const vx = new Float64Array(8), vy = new Float64Array(8), vz = new Float64Array(8);
  const EPS = 1e-6;

  const edgeVertex = (a: number, b: number): number => {
    // a, b : indices locaux de coins (0..7)
    const na = nodes[a], nb = nodes[b];
    const key = na < nb ? na * N + nb : nb * N + na;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const va = val[a], vb = val[b];
    const t = va / (va - vb);
    const id = pos.length / 3;
    pos.push(vx[a] + t * (vx[b] - vx[a]), vy[a] + t * (vy[b] - vy[a]), vz[a] + t * (vz[b] - vz[a]));
    cache.set(key, id);
    return id;
  };
  const addTri = (a: number, b: number, c: number, inC: [number, number, number], outC: [number, number, number]) => {
    const pa = a * 3, pb = b * 3, pc = c * 3;
    const ux = pos[pb] - pos[pa], uy = pos[pb + 1] - pos[pa + 1], uz = pos[pb + 2] - pos[pa + 2];
    const wx = pos[pc] - pos[pa], wy = pos[pc + 1] - pos[pa + 1], wz = pos[pc + 2] - pos[pa + 2];
    const nx_ = uy * wz - uz * wy, ny_ = uz * wx - ux * wz, nz_ = ux * wy - uy * wx;
    const dx = outC[0] - inC[0], dy = outC[1] - inC[1], dz = outC[2] - inC[2];
    if (nx_ * dx + ny_ * dy + nz_ * dz >= 0) idx.push(a, b, c); else idx.push(a, c, b);
  };

  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      let base = k * sz + j * sy;
      for (let i = 0; i < nx - 1; i++, base++) {
        let anyIn = false, anyOut = false;
        for (let c = 0; c < 8; c++) {
          let v = field[base + CORNER_OFF[c]];
          if (v > -EPS && v < EPS) v = EPS;
          val[c] = v;
          if (v > 0) anyIn = true; else anyOut = true;
        }
        if (!(anyIn && anyOut)) continue;
        for (let c = 0; c < 8; c++) {
          nodes[c] = base + CORNER_OFF[c];
          vx[c] = g.ox + (i + CX[c]) * g.h; vy[c] = g.oy + (j + CY[c]) * g.h; vz[c] = g.oz + (k + CZ[c]) * g.h;
        }
        for (const tet of TETS) {
          const ins: number[] = [], outs: number[] = [];
          for (const c of tet) (val[c] > 0 ? ins : outs).push(c);
          if (!ins.length || !outs.length) continue;
          const centroid = (list: number[]): [number, number, number] => {
            let x = 0, y = 0, z = 0;
            for (const c of list) { x += vx[c]; y += vy[c]; z += vz[c]; }
            return [x / list.length, y / list.length, z / list.length];
          };
          const ci = centroid(ins), co = centroid(outs);
          if (ins.length === 1) {
            const a = ins[0];
            addTri(edgeVertex(a, outs[0]), edgeVertex(a, outs[1]), edgeVertex(a, outs[2]), ci, co);
          } else if (outs.length === 1) {
            const d = outs[0];
            addTri(edgeVertex(ins[0], d), edgeVertex(ins[1], d), edgeVertex(ins[2], d), ci, co);
          } else {
            const [a1, a2] = ins, [b1, b2] = outs;
            const e0 = edgeVertex(a1, b1), e1 = edgeVertex(a1, b2), e2 = edgeVertex(a2, b2), e3 = edgeVertex(a2, b1);
            addTri(e0, e1, e2, ci, co);
            addTri(e0, e2, e3, ci, co);
          }
        }
      }
    }
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
