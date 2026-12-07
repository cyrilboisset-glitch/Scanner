import type { TriMesh } from '../mesh/mesh';
import { zipStore } from './zip';

/** 3MF (unité : millimètre). */
export function write3MF(m: TriMesh, name = 'scan'): Uint8Array {
  const enc = new TextEncoder();
  const P = m.positions, T = m.indices;
  const v: string[] = [], t: string[] = [];
  for (let i = 0; i < P.length; i += 3) v.push(`<vertex x="${+P[i].toFixed(5)}" y="${+P[i + 1].toFixed(5)}" z="${+P[i + 2].toFixed(5)}"/>`);
  for (let i = 0; i < T.length; i += 3) t.push(`<triangle v1="${T[i]}" v2="${T[i + 1]}" v3="${T[i + 2]}"/>`);
  const safe = name.replace(/[^A-Za-z0-9 ._-]/g, '_');
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="fr-FR" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n<metadata name="Title">${safe}</metadata>\n<metadata name="Application">Scanner 3D</metadata>\n<resources>\n<object id="1" type="model" name="${safe}">\n<mesh>\n<vertices>\n${v.join('\n')}\n</vertices>\n<triangles>\n${t.join('\n')}\n</triangles>\n</mesh>\n</object>\n</resources>\n<build>\n<item objectid="1"/>\n</build>\n</model>\n`;
  const types = `<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n</Types>\n`;
  const rels = `<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n</Relationships>\n`;
  return zipStore([
    { name: '[Content_Types].xml', data: enc.encode(types) },
    { name: '_rels/.rels', data: enc.encode(rels) },
    { name: '3D/3dmodel.model', data: enc.encode(model) },
  ]);
}
