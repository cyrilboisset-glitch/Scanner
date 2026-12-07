import type { TriMesh } from '../mesh/mesh';

export function writeOBJ(m: TriMesh, name = 'scan'): Uint8Array {
  const lines: string[] = [`# Scanner 3D - unités : mm`, `o ${name}`];
  const P = m.positions;
  for (let i = 0; i < P.length; i += 3) lines.push(`v ${+P[i].toFixed(5)} ${+P[i + 1].toFixed(5)} ${+P[i + 2].toFixed(5)}`);
  for (let i = 0; i < m.indices.length; i += 3) lines.push(`f ${m.indices[i] + 1} ${m.indices[i + 1] + 1} ${m.indices[i + 2] + 1}`);
  return new TextEncoder().encode(lines.join('\n') + '\n');
}

export function readOBJ(bytes: Uint8Array): TriMesh {
  const txt = new TextDecoder().decode(bytes);
  const pos: number[] = [], idx: number[] = [];
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('v ')) { const p = line.split(/\s+/); pos.push(parseFloat(p[1]), parseFloat(p[2]), parseFloat(p[3])); }
    else if (line.startsWith('f ')) {
      const nV = pos.length / 3;
      const f = line.slice(2).trim().split(/\s+/).map((tok: string) => { const v = parseInt(tok.split('/')[0], 10); return v < 0 ? nV + v : v - 1; });
      for (let i = 1; i + 1 < f.length; i++) idx.push(f[0], f[i], f[i + 1]);
    }
  }
  if (!pos.length || !idx.length) throw new Error('OBJ vide ou sans faces.');
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
