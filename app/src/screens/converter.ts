import { h, button, toast, fmt, pickFiles, shareOrDownload } from '../lib/dom';
import { readMeshFile, writeSTL, write3MF, safeFileName, IMPORT_EXTENSIONS } from '@core/io';
import { boundingBox, transformMesh, meshVolume, type TriMesh } from '@core/mesh/mesh';
import { meshHealth } from '@core/mesh/clean';
import { cleanMesh } from '@core/pipeline/scan';
import { scans, uid } from '../lib/storage';
import { meshThumbnail } from '../lib/thumb';
import type { Mounted } from '../main';

const UNITS: Record<string, number> = { mm: 1, cm: 10, m: 1000, pouce: 25.4 };

export default function converter(): Mounted {
  let src: { name: string; mesh: TriMesh } | null = null;
  let out: TriMesh | null = null;
  const info = h('div'); const res = h('div');
  const unit = h('select', { class: 'input', 'aria-label': 'Unité du fichier' }, Object.keys(UNITS).map((u) => h('option', { value: u }, u))) as HTMLSelectElement;
  const up = h('select', { class: 'input', 'aria-label': 'Axe vertical' }, h('option', { value: 'z' }, 'Z vers le haut (comme l’impression 3D)'), h('option', { value: 'y' }, 'Y vers le haut (glTF, OBJ de jeux vidéo)')) as HTMLSelectElement;
  const extra = h('input', { type: 'number', class: 'input', value: '1', step: '0.001', min: '0.0001', inputMode: 'decimal', 'aria-label': 'Facteur supplémentaire' }) as HTMLInputElement;
  const target = h('input', { type: 'number', class: 'input', placeholder: 'ex. 60', min: '0', step: '0.1', inputMode: 'decimal', 'aria-label': 'Plus grande dimension cible' }) as HTMLInputElement;
  const repair = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement;
  const ground = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement;
  const settings = h('div', { class: 'card hide' }, h('h3', { style: 'margin-top:0' }, 'Conversion'),
    h('label', { class: 'field' }, 'Unité du fichier d’origine', unit), h('label', { class: 'field' }, 'Orientation', up),
    h('label', { class: 'field' }, 'Facteur d’échelle supplémentaire', extra), h('label', { class: 'field' }, 'Ou : plus grande dimension finale (mm, laisser vide sinon)', target),
    h('label', { class: 'check' }, repair, 'Réparer (souder, supprimer les fragments, boucher les trous)'), h('label', { class: 'check' }, ground, 'Centrer et poser sur le plateau (Z = 0)'),
    button('Convertir', () => convert(), 'primary'));

  function convert() {
    if (!src) return;
    try {
      let k = UNITS[unit.value] * (+extra.value || 1);
      let m = src.mesh;
      if (up.value === 'y') m = transformMesh(m, (p) => [p[0], -p[2], p[1]]);
      if (+target.value > 0) { const bb = boundingBox(m); const ext = Math.max(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]); k = +target.value / ext; }
      m = transformMesh(m, (p) => [p[0] * k, p[1] * k, p[2] * k]);
      const log: string[] = [];
      if (repair.checked) m = cleanMesh(m, { weld: true, smooth: 0, simplifyTol: 0 }, log);
      if (ground.checked) { const bb = boundingBox(m); const cx = (bb.min[0] + bb.max[0]) / 2, cy = (bb.min[1] + bb.max[1]) / 2; m = transformMesh(m, (p) => [p[0] - cx, p[1] - cy, p[2] - bb.min[2]]); }
      out = m;
      const hl = meshHealth(m), bb = boundingBox(m);
      res.replaceChildren(h('div', { class: 'card ' + (hl.watertight ? 'okc' : 'warn') }, h('h3', { style: 'margin-top:0' }, 'Résultat'),
        h('p', null, h('b', null, `${fmt(bb.max[0] - bb.min[0], 2)} × ${fmt(bb.max[1] - bb.min[1], 2)} × ${fmt(bb.max[2] - bb.min[2], 2)} mm`), ` — ${hl.triangles.toLocaleString('fr-FR')} triangles, `, h('span', { class: 'badge ' + (hl.watertight ? 'ok' : 'warn') }, hl.watertight ? 'étanche' : 'non étanche')),
        h('ul', { class: 'tight muted' }, [...log, ...hl.summary].map((l) => h('li', null, l))),
        h('div', { class: 'row' },
          button('Exporter en STL', async () => { toast(await shareOrDownload(safeFileName(src!.name, 'stl'), writeSTL(out!), 'model/stl'), 'ok'); }, 'primary'),
          button('Exporter en 3MF', async () => { toast(await shareOrDownload(safeFileName(src!.name, '3mf'), write3MF(out!, src!.name), 'model/3mf'), 'ok'); }),
          button('Ajouter à la bibliothèque', async () => { const rec = { id: uid(), name: src!.name, created: Date.now(), dims: [bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]] as [number, number, number], triangles: hl.triangles, watertight: hl.watertight, volume: Math.abs(meshVolume(out!)), thumb: meshThumbnail(out!) }; await scans.putMesh(rec.id, new Blob([writeSTL(out!) as BlobPart], { type: 'model/stl' })); await scans.put(rec); location.hash = `#/resultat/${rec.id}`; }, 'ghost'))));
    } catch (e) { toast('Conversion impossible : ' + (e as Error).message, 'error'); }
  }

  const el = h('div', null, h('p', null, 'Convertissez un modèle 3D (GLB, glTF, OBJ, PLY, STL) en STL à la bonne échelle, avec réparation du maillage. Tout est local.'),
    button('Choisir un fichier', async () => {
      const files = await pickFiles(IMPORT_EXTENSIONS.map((e) => '.' + e).join(','), true); if (!files.length) return;
      const main = files.find((f) => IMPORT_EXTENSIONS.includes(f.name.split('.').pop()!.toLowerCase())) ?? files[0];
      try {
        const side = new Map<string, Uint8Array>(); for (const f of files) if (f !== main) side.set(f.name, new Uint8Array(await f.arrayBuffer()));
        const m = readMeshFile(main.name, new Uint8Array(await main.arrayBuffer()), (uri) => side.get(decodeURIComponent(uri.split('/').pop()!)));
        src = { name: main.name.replace(/\.[^.]+$/, ''), mesh: m }; out = null; res.replaceChildren();
        const ext = main.name.split('.').pop()!.toLowerCase(); const gl = ext === 'glb' || ext === 'gltf';
        unit.value = gl ? 'm' : 'mm'; up.value = gl ? 'y' : 'z';
        const bb = boundingBox(m);
        info.replaceChildren(h('div', { class: 'card' }, h('b', null, main.name), h('p', { class: 'muted' }, `${(m.indices.length / 3).toLocaleString('fr-FR')} triangles ; boîte brute ${fmt(bb.max[0] - bb.min[0], 3)} × ${fmt(bb.max[1] - bb.min[1], 3)} × ${fmt(bb.max[2] - bb.min[2], 3)} (unités du fichier). ${gl ? 'glTF : mètres, Y vers le haut par convention.' : ''}`)));
        settings.classList.remove('hide');
      } catch (e) { toast('Lecture impossible : ' + (e as Error).message, 'error'); }
    }, 'primary big'), info, settings, res);
  return { el };
}
