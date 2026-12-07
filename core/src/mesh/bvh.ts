import type { TriMesh } from './mesh';

/** BVH d'AABB sur triangles (séparation médiane) : requêtes de point le plus proche. */
export class TriBVH {
  private nodes: Float32Array;     // [minx,miny,minz,maxx,maxy,maxz] par nœud
  private left: Int32Array; private right: Int32Array; private start: Int32Array; private count: Int32Array;
  private order: Int32Array;
  private nNodes = 0;
  constructor(public mesh: TriMesh, leafSize = 6) {
    const nT = mesh.indices.length / 3;
    this.order = Int32Array.from({ length: nT }, (_, i) => i);
    const maxNodes = Math.max(1, 2 * Math.ceil(nT / leafSize) + 2) * 2;
    this.nodes = new Float32Array(maxNodes * 6);
    this.left = new Int32Array(maxNodes).fill(-1); this.right = new Int32Array(maxNodes).fill(-1);
    this.start = new Int32Array(maxNodes); this.count = new Int32Array(maxNodes);
    const cen = new Float32Array(nT * 3);
    const P = mesh.positions, T = mesh.indices;
    for (let i = 0; i < nT; i++) for (let k = 0; k < 3; k++) cen[3 * i + k] = (P[3 * T[3 * i] + k] + P[3 * T[3 * i + 1] + k] + P[3 * T[3 * i + 2] + k]) / 3;
    const build = (s: number, e: number): number => {
      const id = this.nNodes++;
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = s; i < e; i++) {
        const t = this.order[i];
        for (let v = 0; v < 3; v++) for (let k = 0; k < 3; k++) { const c = P[3 * T[3 * t + v] + k]; if (c < mn[k]) mn[k] = c; if (c > mx[k]) mx[k] = c; }
      }
      for (let k = 0; k < 3; k++) { this.nodes[6 * id + k] = mn[k]; this.nodes[6 * id + 3 + k] = mx[k]; }
      if (e - s <= leafSize) { this.start[id] = s; this.count[id] = e - s; return id; }
      let axis = 0, ext = -1;
      for (let k = 0; k < 3; k++) if (mx[k] - mn[k] > ext) { ext = mx[k] - mn[k]; axis = k; }
      const sub = Array.from(this.order.subarray(s, e)).sort((a, b) => cen[3 * a + axis] - cen[3 * b + axis]);
      this.order.set(sub, s);
      const mid = (s + e) >> 1;
      this.left[id] = build(s, mid); this.right[id] = build(mid, e);
      return id;
    };
    if (nT > 0) build(0, nT);
  }
  /** distance au point le plus proche du maillage */
  distance(x: number, y: number, z: number): number {
    let best = Infinity;
    const stack = [0];
    const P = this.mesh.positions, T = this.mesh.indices;
    while (stack.length) {
      const id = stack.pop()!;
      const o = 6 * id;
      const dx = Math.max(this.nodes[o] - x, 0, x - this.nodes[o + 3]), dy = Math.max(this.nodes[o + 1] - y, 0, y - this.nodes[o + 4]), dz = Math.max(this.nodes[o + 2] - z, 0, z - this.nodes[o + 5]);
      if (dx * dx + dy * dy + dz * dz >= best) continue;
      if (this.left[id] < 0) {
        for (let i = this.start[id]; i < this.start[id] + this.count[id]; i++) {
          const t = this.order[i] * 3;
          const d = pointTri(x, y, z, P, T[t] * 3, T[t + 1] * 3, T[t + 2] * 3);
          if (d < best) best = d;
        }
      } else {
        // visiter d'abord le plus proche
        const l = this.left[id], r = this.right[id];
        const dl = boxDist(this.nodes, 6 * l, x, y, z), dr = boxDist(this.nodes, 6 * r, x, y, z);
        if (dl < dr) { stack.push(r, l); } else { stack.push(l, r); }
      }
    }
    return Math.sqrt(best);
  }
}
function boxDist(n: Float32Array, o: number, x: number, y: number, z: number) {
  const dx = Math.max(n[o] - x, 0, x - n[o + 3]), dy = Math.max(n[o + 1] - y, 0, y - n[o + 4]), dz = Math.max(n[o + 2] - z, 0, z - n[o + 5]);
  return dx * dx + dy * dy + dz * dz;
}
/** carré de la distance point–triangle (Ericson) */
function pointTri(px: number, py: number, pz: number, P: Float32Array, ia: number, ib: number, ic: number): number {
  const ax = P[ia], ay = P[ia + 1], az = P[ia + 2];
  const abx = P[ib] - ax, aby = P[ib + 1] - ay, abz = P[ib + 2] - az;
  const acx = P[ic] - ax, acy = P[ic + 1] - ay, acz = P[ic + 2] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  const sq = (x: number, y: number, z: number) => x * x + y * y + z * z;
  if (d1 <= 0 && d2 <= 0) return sq(apx, apy, apz);
  const bpx = px - P[ib], bpy = py - P[ib + 1], bpz = pz - P[ib + 2];
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return sq(bpx, bpy, bpz);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return sq(apx - v * abx, apy - v * aby, apz - v * abz); }
  const cpx = px - P[ic], cpy = py - P[ic + 1], cpz = pz - P[ic + 2];
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return sq(cpx, cpy, cpz);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return sq(apx - w * acx, apy - w * acy, apz - w * acz); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    const bcx = P[ic] - P[ib], bcy = P[ic + 1] - P[ib + 1], bcz = P[ic + 2] - P[ib + 2];
    return sq(bpx - w * bcx, bpy - w * bcy, bpz - w * bcz);
  }
  const denom = 1 / (va + vb + vc), v = vb * denom, w = vc * denom;
  return sq(apx - abx * v - acx * w, apy - aby * v - acy * w, apz - abz * v - acz * w);
}
