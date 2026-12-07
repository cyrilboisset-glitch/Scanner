import type { TriMesh } from '../mesh/mesh';

/** STL binaire (unités : mm). */
export function writeSTL(m: TriMesh, header = 'Scanner 3D - mm'): Uint8Array {
  const nT = m.indices.length / 3;
  const buf = new ArrayBuffer(84 + 50 * nT);
  const dv = new DataView(buf);
  const hb = new TextEncoder().encode(header.slice(0, 79));
  new Uint8Array(buf, 0, 80).set(hb);
  dv.setUint32(80, nT, true);
  const P = m.positions, T = m.indices;
  let o = 84;
  for (let t = 0; t < nT; t++) {
    const a = T[3 * t] * 3, b = T[3 * t + 1] * 3, c = T[3 * t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true); o += 12;
    for (const i of [a, b, c]) { dv.setFloat32(o, P[i], true); dv.setFloat32(o + 4, P[i + 1], true); dv.setFloat32(o + 8, P[i + 2], true); o += 12; }
    dv.setUint16(o, 0, true); o += 2;
  }
  return new Uint8Array(buf);
}

/** STL binaire ou ASCII → maillage indexé (sommets soudés par égalité exacte). */
export function readSTL(bytes: Uint8Array): TriMesh {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let binary = false;
  if (bytes.byteLength >= 84) { const n = dv.getUint32(80, true); if (84 + 50 * n === bytes.byteLength) binary = true; }
  if (!binary) {
    const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 256))).trimStart().toLowerCase();
    if (!head.startsWith('solid') && bytes.byteLength >= 84) binary = true;
  }
  const map = new Map<string, number>();
  const pos: number[] = [], idx: number[] = [];
  const add = (x: number, y: number, z: number) => {
    const k = Math.fround(x) + ',' + Math.fround(y) + ',' + Math.fround(z);
    let i = map.get(k);
    if (i === undefined) { i = pos.length / 3; map.set(k, i); pos.push(x, y, z); }
    idx.push(i);
  };
  if (binary) {
    const n = dv.getUint32(80, true);
    let o = 84;
    for (let t = 0; t < n; t++) {
      o += 12;
      for (let v = 0; v < 3; v++) { add(dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true)); o += 12; }
      o += 2;
    }
  } else {
    const txt = new TextDecoder().decode(bytes);
    const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(txt))) add(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
    if (idx.length % 3) throw new Error('STL ASCII invalide (nombre de sommets non multiple de 3).');
  }
  if (!idx.length) throw new Error('STL vide ou illisible.');
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
