/** Maillage triangulaire indexé. Unités : millimètres. */
export interface TriMesh { positions: Float32Array; indices: Uint32Array }

export const triCount = (m: TriMesh) => m.indices.length / 3;
export const vertCount = (m: TriMesh) => m.positions.length / 3;

export function boundingBox(m: TriMesh): { min: [number, number, number]; max: [number, number, number] } {
  const mn: [number, number, number] = [Infinity, Infinity, Infinity], mx: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const p = m.positions;
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { if (p[i + k] < mn[k]) mn[k] = p[i + k]; if (p[i + k] > mx[k]) mx[k] = p[i + k]; }
  return { min: mn, max: mx };
}

export function cloneMesh(m: TriMesh): TriMesh { return { positions: new Float32Array(m.positions), indices: new Uint32Array(m.indices) }; }

export function mergeMeshes(list: TriMesh[]): TriMesh {
  let nv = 0, nt = 0;
  for (const m of list) { nv += m.positions.length; nt += m.indices.length; }
  const positions = new Float32Array(nv), indices = new Uint32Array(nt);
  let ov = 0, ot = 0;
  for (const m of list) {
    positions.set(m.positions, ov);
    const base = ov / 3;
    for (let i = 0; i < m.indices.length; i++) indices[ot + i] = m.indices[i] + base;
    ov += m.positions.length; ot += m.indices.length;
  }
  return { positions, indices };
}

export function transformMesh(m: TriMesh, f: (p: [number, number, number]) => [number, number, number]): TriMesh {
  const out = cloneMesh(m);
  for (let i = 0; i < out.positions.length; i += 3) {
    const q = f([out.positions[i], out.positions[i + 1], out.positions[i + 2]]);
    out.positions[i] = q[0]; out.positions[i + 1] = q[1]; out.positions[i + 2] = q[2];
  }
  return out;
}

/** Volume signé (mm³) ; positif si les normales sortent. */
export function meshVolume(m: TriMesh): number {
  const p = m.positions, t = m.indices;
  let v = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}
export function meshArea(m: TriMesh): number {
  const p = m.positions, t = m.indices;
  let s = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    s += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  }
  return s;
}

/** Boîte (x,y centrés, base à z=0). */
export function boxMesh(sx: number, sy: number, sz: number): TriMesh {
  const x = sx / 2, y = sy / 2;
  const positions = new Float32Array([-x, -y, 0, x, -y, 0, x, y, 0, -x, y, 0, -x, -y, sz, x, -y, sz, x, y, sz, -x, y, sz]);
  const f = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  return { positions, indices: new Uint32Array(f) };
}

/** Cylindre de révolution (axe Z, base à z0). */
export function cylinderMesh(r: number, h: number, seg = 96, z0 = 0): TriMesh {
  const pos: number[] = [], idx: number[] = [];
  for (let i = 0; i < seg; i++) { const a = (2 * Math.PI * i) / seg; pos.push(r * Math.cos(a), r * Math.sin(a), z0); }
  for (let i = 0; i < seg; i++) { const a = (2 * Math.PI * i) / seg; pos.push(r * Math.cos(a), r * Math.sin(a), z0 + h); }
  pos.push(0, 0, z0, 0, 0, z0 + h);
  const cb = 2 * seg, ct = 2 * seg + 1;
  for (let i = 0; i < seg; i++) {
    const j = (i + 1) % seg;
    idx.push(i, j, seg + j, i, seg + j, seg + i);
    idx.push(cb, j, i);
    idx.push(ct, seg + i, seg + j);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
