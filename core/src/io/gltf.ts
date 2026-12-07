import type { TriMesh } from '../mesh/mesh';
import { mergeMeshes } from '../mesh/mesh';

type J = any;
const COMP: Record<number, { size: number; get: (dv: DataView, o: number) => number }> = {
  5120: { size: 1, get: (d, o) => d.getInt8(o) }, 5121: { size: 1, get: (d, o) => d.getUint8(o) },
  5122: { size: 2, get: (d, o) => d.getInt16(o, true) }, 5123: { size: 2, get: (d, o) => d.getUint16(o, true) },
  5125: { size: 4, get: (d, o) => d.getUint32(o, true) }, 5126: { size: 4, get: (d, o) => d.getFloat32(o, true) },
};
const NCOMP: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function b64(s: string): Uint8Array { const bin = atob(s); const o = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i); return o; }

function matMul(a: number[], b: number[]): number[] { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; }
function nodeMatrix(n: J): number[] {
  if (n.matrix) return n.matrix;
  const t = n.translation ?? [0, 0, 0], q = n.rotation ?? [0, 0, 0, 1], s = n.scale ?? [1, 1, 1];
  const [x, y, z, w] = q;
  const r = [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0, 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0, 2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0, 0, 0, 0, 1];
  return [r[0] * s[0], r[1] * s[0], r[2] * s[0], 0, r[4] * s[1], r[5] * s[1], r[6] * s[1], 0, r[8] * s[2], r[9] * s[2], r[10] * s[2], 0, t[0], t[1], t[2], 1];
}

/** glTF/GLB → TriMesh (unités du fichier, en général des mètres). `resolve` fournit les tampons externes (.bin). */
export function readGLTF(bytes: Uint8Array, resolve?: (uri: string) => Uint8Array | undefined): TriMesh {
  let json: J, bin: Uint8Array | undefined;
  const dv0 = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length > 12 && dv0.getUint32(0, true) === 0x46546c67) {
    let o = 12;
    while (o + 8 <= bytes.length) {
      const len = dv0.getUint32(o, true), type = dv0.getUint32(o + 4, true);
      const chunk = bytes.subarray(o + 8, o + 8 + len);
      if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
      else if (type === 0x004e4942) bin = chunk;
      o += 8 + len + ((4 - (len % 4)) % 4);
    }
  } else json = JSON.parse(new TextDecoder().decode(bytes));
  if (!json) throw new Error('glTF invalide.');
  const buffers: Uint8Array[] = (json.buffers ?? []).map((b: J, i: number) => {
    if (!b.uri) { if (i === 0 && bin) return bin; throw new Error('glTF : tampon manquant.'); }
    if (b.uri.startsWith('data:')) return b64(b.uri.slice(b.uri.indexOf(',') + 1));
    const r = resolve?.(b.uri); if (!r) throw new Error(`glTF : fichier externe « ${b.uri} » introuvable (importez le .glb autonome).`); return r;
  });
  const readAcc = (ai: number): number[][] => {
    const a = json.accessors[ai], bv = json.bufferViews[a.bufferView ?? 0];
    const buf = buffers[bv.buffer], c = COMP[a.componentType], nc = NCOMP[a.type];
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const stride = bv.byteStride || c.size * nc;
    const base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const out: number[][] = [];
    for (let i = 0; i < a.count; i++) { const e: number[] = []; for (let k = 0; k < nc; k++) e.push(c.get(dv, base + i * stride + k * c.size)); out.push(e); }
    return out;
  };
  const meshes: TriMesh[] = [];
  const visit = (ni: number, parent: number[]) => {
    const n = json.nodes[ni];
    const M = matMul(parent, nodeMatrix(n));
    if (n.mesh !== undefined) {
      for (const prim of json.meshes[n.mesh].primitives) {
        if ((prim.mode ?? 4) !== 4) continue;
        const pos = readAcc(prim.attributes.POSITION);
        const idx = prim.indices !== undefined ? readAcc(prim.indices).map((e) => e[0]) : pos.map((_, i) => i);
        const P = new Float32Array(pos.length * 3);
        pos.forEach((p, i) => { P[3 * i] = M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12]; P[3 * i + 1] = M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13]; P[3 * i + 2] = M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14]; });
        meshes.push({ positions: P, indices: Uint32Array.from(idx) });
      }
    }
    for (const c of n.children ?? []) visit(c, M);
  };
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const scene = json.scenes?.[json.scene ?? 0];
  const roots: number[] = scene?.nodes ?? (json.nodes ?? []).map((_: J, i: number) => i);
  for (const r of roots) visit(r, I);
  if (!meshes.length) throw new Error('glTF sans maillage triangulaire.');
  return mergeMeshes(meshes);
}
