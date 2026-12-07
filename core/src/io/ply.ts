import type { TriMesh } from '../mesh/mesh';

export function writePLY(m: TriMesh): Uint8Array {
  const nV = m.positions.length / 3, nT = m.indices.length / 3;
  const header = `ply\nformat binary_little_endian 1.0\ncomment Scanner 3D - unites mm\nelement vertex ${nV}\nproperty float x\nproperty float y\nproperty float z\nelement face ${nT}\nproperty list uchar int vertex_indices\nend_header\n`;
  const hb = new TextEncoder().encode(header);
  const out = new Uint8Array(hb.length + nV * 12 + nT * 13);
  out.set(hb);
  const dv = new DataView(out.buffer);
  let o = hb.length;
  for (let i = 0; i < m.positions.length; i++) { dv.setFloat32(o, m.positions[i], true); o += 4; }
  for (let t = 0; t < nT; t++) { dv.setUint8(o++, 3); for (let k = 0; k < 3; k++) { dv.setInt32(o, m.indices[3 * t + k], true); o += 4; } }
  return out;
}

export function readPLY(bytes: Uint8Array): TriMesh {
  // en-tête ASCII
  let hEnd = -1;
  const asText = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
  const m = /end_header\r?\n/.exec(asText);
  if (!m) throw new Error('PLY : en-tête invalide.');
  hEnd = m.index + m[0].length;
  const header = asText.slice(0, hEnd).split(/\r?\n/);
  let format = 'ascii';
  type Elem = { name: string; count: number; props: { name: string; type: string; list?: [string, string] }[] };
  const elems: Elem[] = [];
  for (const l of header) {
    const p = l.trim().split(/\s+/);
    if (p[0] === 'format') format = p[1];
    else if (p[0] === 'element') elems.push({ name: p[1], count: parseInt(p[2], 10), props: [] });
    else if (p[0] === 'property' && elems.length) {
      if (p[1] === 'list') elems[elems.length - 1].props.push({ name: p[4], type: p[3], list: [p[2], p[3]] });
      else elems[elems.length - 1].props.push({ name: p[2], type: p[1] });
    }
  }
  const sizes: Record<string, number> = { char: 1, uchar: 1, int8: 1, uint8: 1, short: 2, ushort: 2, int16: 2, uint16: 2, int: 4, uint: 4, int32: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
  const pos: number[] = [], idx: number[] = [];
  if (format === 'ascii') {
    const toks = new TextDecoder().decode(bytes.subarray(hEnd)).split(/\s+/).filter(Boolean);
    let t = 0;
    for (const e of elems) for (let i = 0; i < e.count; i++) {
      const vals: Record<string, number> = {}; let face: number[] | null = null;
      for (const pr of e.props) {
        if (pr.list) { const n = parseInt(toks[t++], 10); const l: number[] = []; for (let k = 0; k < n; k++) l.push(parseInt(toks[t++], 10)); if (pr.name.startsWith('vertex_ind')) face = l; }
        else vals[pr.name] = parseFloat(toks[t++]);
      }
      if (e.name === 'vertex') pos.push(vals.x, vals.y, vals.z);
      else if (e.name === 'face' && face) for (let k = 1; k + 1 < face.length; k++) idx.push(face[0], face[k], face[k + 1]);
    }
  } else {
    const le = format === 'binary_little_endian';
    const dv = new DataView(bytes.buffer, bytes.byteOffset + hEnd, bytes.byteLength - hEnd);
    let o = 0;
    const rd = (type: string): number => {
      const s = sizes[type]; if (!s) throw new Error('PLY : type inconnu ' + type);
      let v: number;
      switch (type) {
        case 'char': case 'int8': v = dv.getInt8(o); break;
        case 'uchar': case 'uint8': v = dv.getUint8(o); break;
        case 'short': case 'int16': v = dv.getInt16(o, le); break;
        case 'ushort': case 'uint16': v = dv.getUint16(o, le); break;
        case 'int': case 'int32': v = dv.getInt32(o, le); break;
        case 'uint': case 'uint32': v = dv.getUint32(o, le); break;
        case 'float': case 'float32': v = dv.getFloat32(o, le); break;
        default: v = dv.getFloat64(o, le);
      }
      o += s; return v;
    };
    for (const e of elems) for (let i = 0; i < e.count; i++) {
      const vals: Record<string, number> = {}; let face: number[] | null = null;
      for (const pr of e.props) {
        if (pr.list) { const n = rd(pr.list[0]); const l: number[] = []; for (let k = 0; k < n; k++) l.push(rd(pr.list[1])); if (pr.name.startsWith('vertex_ind')) face = l; }
        else vals[pr.name] = rd(pr.type);
      }
      if (e.name === 'vertex') pos.push(vals.x, vals.y, vals.z);
      else if (e.name === 'face' && face) for (let k = 1; k + 1 < face.length; k++) idx.push(face[0], face[k], face[k + 1]);
    }
  }
  if (!pos.length) throw new Error('PLY sans sommets.');
  if (!idx.length) throw new Error('PLY sans faces (nuage de points non pris en charge : fournissez un maillage).');
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
