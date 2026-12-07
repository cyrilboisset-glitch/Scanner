import { h, button, toast, fmt, shareOrDownload, promptDialog, confirmDialog } from '../lib/dom';
import { scans, type ScanRecord } from '../lib/storage';
import { MeshViewer } from '../lib/viewer';
import { ensureManifold } from '../lib/manifoldMain';
import { meshThumbnail } from '../lib/thumb';
import { readSTL, writeSTL, write3MF, writeOBJ, writePLY, safeFileName } from '@core/io';
import { boundingBox, meshVolume, transformMesh, type TriMesh } from '@core/mesh/mesh';
import { meshHealth } from '@core/mesh/clean';
import { cleanMesh } from '@core/pipeline/scan';
import { cutByPlane, drillHole, mirrorMesh, offsetMesh } from '@core/mesh/ops';
import { orientForPrinting } from '@core/mesh/orient';
import type { Mounted, Ctx } from '../main';

type Fmt = 'stl' | '3mf' | 'obj' | 'ply';
const AX: [number, number, number][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

export async function encodeMesh(m: TriMesh, f: Fmt, name: string): Promise<{ data: Uint8Array; type: string }> {
  switch (f) {
    case 'stl': return { data: writeSTL(m), type: 'model/stl' };
    case '3mf': return { data: write3MF(m, name), type: 'model/3mf' };
    case 'obj': return { data: writeOBJ(m, name), type: 'text/plain' };
    case 'ply': return { data: writePLY(m), type: 'application/octet-stream' };
  }
}

export default async function result(ctx: Ctx): Promise<Mounted> {
  const rec0 = ctx.params.id ? await scans.get(ctx.params.id) : undefined;
  const blob = rec0 ? await scans.mesh(rec0.id) : null;
  if (!rec0 || !blob) return { el: h('div', { class: 'card err' }, 'Scan introuvable. ', h('a', { href: '#/bibliotheque' }, 'Bibliothèque')) };
  const rec: ScanRecord = rec0;
  ctx.setTitle(rec.name);
  let current = readSTL(new Uint8Array(await blob.arrayBuffer()));
  const undo: TriMesh[] = []; const redo: TriMesh[] = [];
  let dirty = false;
  const viewer = new MeshViewer();
  if (!MeshViewer.webglAvailable()) return { el: h('div', { class: 'card err' }, 'WebGL n’est pas disponible sur ce navigateur : la visionneuse 3D ne peut pas s’afficher. Vous pouvez tout de même exporter le fichier.', h('div', { class: 'row' }, button('Exporter en STL', async () => { toast(await shareOrDownload(safeFileName(rec.name, 'stl'), writeSTL(current)), 'ok'); }, 'primary'))) };
  viewer.setMesh(current);
  const healthBox = h('div', { class: 'card' });
  const measureOut = h('p', { class: 'muted' }, 'Mode mesure désactivé.');
  const undoBtn = button('↶ Annuler', () => step(-1), 'small'); const redoBtn = button('↷ Rétablir', () => step(1), 'small');
  const sync = () => { undoBtn.disabled = !undo.length; redoBtn.disabled = !redo.length; };

  function renderHealth() {
    const hl = meshHealth(current); const bb = boundingBox(current);
    const sz = [0, 1, 2].map((k) => bb.max[k] - bb.min[k]);
    healthBox.replaceChildren(h('h3', { style: 'margin-top:0' }, 'Rapport de santé ', h('span', { class: 'badge ' + (hl.watertight ? 'ok' : 'warn') }, hl.watertight ? 'prêt à imprimer' : 'à réparer')),
      h('table', null, h('tbody', null,
        h('tr', null, h('td', null, 'Dimensions (X × Y × Z)'), h('td', { class: 'num' }, `${fmt(sz[0], 1)} × ${fmt(sz[1], 1)} × ${fmt(sz[2], 1)} mm`)),
        h('tr', null, h('td', null, 'Volume'), h('td', { class: 'num' }, `${fmt(Math.abs(hl.volume) / 1000, 2)} cm³`)),
        h('tr', null, h('td', null, 'Surface'), h('td', { class: 'num' }, `${fmt(hl.area / 100, 1)} cm²`)),
        h('tr', null, h('td', null, 'Triangles'), h('td', { class: 'num' }, hl.triangles.toLocaleString('fr-FR'))),
        h('tr', null, h('td', null, 'Composantes'), h('td', { class: 'num' }, String(hl.components))),
        h('tr', null, h('td', null, 'Arêtes libres / non-manifold'), h('td', { class: 'num' }, `${hl.boundaryEdges} / ${hl.nonManifoldEdges}`)),
        h('tr', null, h('td', null, 'Genre (trous traversants)'), h('td', { class: 'num' }, hl.genus === null ? '—' : String(hl.genus))))),
      h('ul', { class: 'tight' }, hl.summary.map((s) => h('li', null, s))),
      hl.watertight ? '' : button('Réparer automatiquement', () => apply('réparation', () => cleanMesh(current, { weld: true, smooth: 0, simplifyTol: 0 })), 'small primary'));
  }
  function push(m: TriMesh) { undo.push(current); redo.length = 0; current = m; dirty = true; viewer.setMesh(current, true); renderHealth(); sync(); }
  function step(dir: -1 | 1) {
    if (dir < 0 && undo.length) { redo.push(current); current = undo.pop()!; } else if (dir > 0 && redo.length) { undo.push(current); current = redo.pop()!; } else return;
    dirty = true; viewer.setMesh(current, true); renderHealth(); sync();
  }
  async function apply(label: string, fn: () => TriMesh) {
    try { await ensureManifold(); const m = fn(); if (!m.indices.length) throw new Error('le résultat est vide'); push(m); toast(`${label} : fait`, 'ok', 1800); }
    catch (e) { toast(`${label} impossible : ${(e as Error).message}. Si le maillage n’est pas étanche, utilisez d’abord « Réparer ».`, 'error'); }
  }
  const num = (label: string, value: number, step = 0.1, min?: number, max?: number) => { const i = h('input', { type: 'number', class: 'input', step: String(step), value: String(value), min: min !== undefined ? String(min) : undefined, max: max !== undefined ? String(max) : undefined, inputMode: 'decimal', 'aria-label': label }) as HTMLInputElement; return { i, f: h('label', { class: 'field' }, label, i), get v() { return parseFloat(i.value.replace(',', '.')); } }; };

  // ── mesure / échelle ──
  let measured: number | null = null;
  viewer.onMeasure = (d) => { measured = d; measureOut.textContent = d === null ? 'Touchez deux points sur la pièce.' : `Distance mesurée : ${fmt(d, 2)} mm`; real.i.value = d ? d.toFixed(2) : ''; };
  const real = num('Longueur réelle de cette distance (mm)', 0, 0.01);
  const measureBtn = button('Activer la mesure (2 points)', () => { const on = measureBtn.dataset.on !== '1'; measureBtn.dataset.on = on ? '1' : ''; measureBtn.textContent = on ? 'Mesure activée — touchez 2 points' : 'Activer la mesure (2 points)'; viewer.setMode(on ? 'measure' : 'orbit'); if (!on) measureOut.textContent = 'Mode mesure désactivé.'; else measureOut.textContent = 'Touchez deux points sur la pièce.'; }, 'small');
  const scaleBtn = button('Corriger l’échelle', () => {
    if (!measured || !(real.v > 0)) { toast('Mesurez d’abord une distance, puis saisissez sa valeur réelle.', 'error'); return; }
    const k = real.v / measured;
    if (k < 0.5 || k > 2) { toast('Facteur d’échelle invraisemblable (hors 0,5–2).', 'error'); return; }
    push(transformMesh(current, (p) => [p[0] * k, p[1] * k, p[2] * k])); toast(`Échelle corrigée ×${k.toFixed(4)}`, 'ok');
  }, 'small primary');

  // ── coupe d'affichage ──
  const clipAx = h('select', { class: 'input', 'aria-label': 'Axe de coupe' }, h('option', { value: '0' }, 'X'), h('option', { value: '1' }, 'Y'), h('option', { value: '2', selected: true }, 'Z')) as HTMLSelectElement;
  const clipRange = h('input', { type: 'range', min: '0', max: '1000', value: '1000', 'aria-label': 'Position du plan de coupe' }) as HTMLInputElement;
  const clipOn = h('input', { type: 'checkbox' }) as HTMLInputElement; const clipFlip = h('input', { type: 'checkbox' }) as HTMLInputElement;
  const clipPos = () => { const bb = boundingBox(current); const a = +clipAx.value; return bb.min[a] + (bb.max[a] - bb.min[a]) * (+clipRange.value / 1000); };
  const clipLabel = h('span', { class: 'muted' });
  const updClip = () => { const p = clipPos(); viewer.setClip(clipOn.checked, +clipAx.value, p, clipFlip.checked); clipLabel.textContent = `plan à ${'XYZ'[+clipAx.value]} = ${fmt(p, 1)} mm`; };
  [clipAx, clipRange, clipOn, clipFlip].forEach((e) => e.addEventListener('input', updClip));

  // ── édition ──
  let picked: { point: [number, number, number]; normal: [number, number, number] } | null = null;
  const pickOut = h('p', { class: 'muted' }, 'Aucun point choisi.');
  viewer.onPick = (p) => { picked = p; pickOut.textContent = `Point choisi : ${p.point.map((v) => fmt(v, 1)).join(' ; ')} mm.`; viewer.setMode('orbit'); pickBtn.textContent = 'Choisir le point du trou sur la pièce'; };
  const pickBtn = button('Choisir le point du trou sur la pièce', () => { viewer.setMode('pick'); pickBtn.textContent = 'Touchez la surface…'; }, 'small');
  const holeD = num('Diamètre du trou (mm)', 4, 0.1, 0.5, 200), holeDepth = num('Profondeur (mm)', 10, 0.5, 0.5, 500);
  const cutAx = h('select', { class: 'input', 'aria-label': 'Axe de la coupe plane' }, h('option', { value: '0' }, 'X'), h('option', { value: '1' }, 'Y'), h('option', { value: '2', selected: true }, 'Z (dessous)')) as HTMLSelectElement;
  const cutPos = num('Position de la coupe (mm)', 0, 0.1);
  const cutSide = h('select', { class: 'input', 'aria-label': 'Côté conservé' }, h('option', { value: '1' }, 'Garder le côté + (au-dessus)'), h('option', { value: '-1' }, 'Garder le côté − (en dessous)')) as HTMLSelectElement;
  const offD = num('Jeu (mm, + épaissit / − amincit)', 0.2, 0.05, -2, 2);
  const mirAx = h('select', { class: 'input', 'aria-label': 'Axe du miroir' }, h('option', { value: '0' }, 'Plan YZ (miroir en X)'), h('option', { value: '1' }, 'Plan XZ (miroir en Y)'), h('option', { value: '2' }, 'Plan XY (miroir en Z)')) as HTMLSelectElement;
  const mirMerge = h('input', { type: 'checkbox' }) as HTMLInputElement;

  const edit = h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Édition pour l’impression'),
    h('div', { class: 'row' }, undoBtn, redoBtn, button('Orienter pour l’impression', () => apply('orientation', () => { const r = orientForPrinting(current); toast(`Orientation : surplomb ${fmt(r.overhangArea / 100, 1)} cm², contact ${fmt(r.contactArea / 100, 1)} cm²`, 'info'); return r.mesh; }), 'small primary')),
    h('details', null, h('summary', null, 'Trou cylindrique'), pickBtn, pickOut, holeD.f, holeDepth.f,
      button('Percer', () => { if (!picked) { toast('Choisissez d’abord un point sur la surface.', 'error'); return; } apply('trou', () => drillHole(current, picked!.point, picked!.normal, holeD.v, holeDepth.v)); }, 'small primary')),
    h('details', null, h('summary', null, 'Coupe plane (face plate)'), h('label', { class: 'field' }, 'Axe', cutAx), cutPos.f, h('label', { class: 'field' }, 'Côté', cutSide),
      h('div', { class: 'row' }, button('Utiliser le plan de coupe affiché', () => { cutAx.value = clipAx.value; cutPos.i.value = clipPos().toFixed(2); }, 'small ghost'), button('Couper', () => apply('coupe', () => { const n = [0, 0, 0] as [number, number, number]; const s = +cutSide.value; n[+cutAx.value] = s; return cutByPlane(current, n, s * cutPos.v); }), 'small primary'))),
    h('details', null, h('summary', null, 'Jeu / tolérance (offset)'), h('p', { class: 'muted' }, 'Déplace la surface le long de ses normales (faibles valeurs, ≲ 1 mm).'), offD.f, button('Appliquer le jeu', () => apply('jeu', () => offsetMesh(current, offD.v)), 'small primary')),
    h('details', null, h('summary', null, 'Miroir'), h('label', { class: 'field' }, 'Plan', mirAx), h('label', { class: 'check' }, mirMerge, 'Fusionner avec l’original (pièce symétrique)'), button('Appliquer le miroir', () => apply('miroir', () => mirrorMesh(current, AX[+mirAx.value], mirMerge.checked, 0)), 'small primary')));

  // ── export ──
  const fmtSel = h('select', { class: 'input', 'aria-label': 'Format' }, h('option', { value: 'stl' }, 'STL binaire (recommandé)'), h('option', { value: '3mf' }, '3MF'), h('option', { value: 'obj' }, 'OBJ'), h('option', { value: 'ply' }, 'PLY')) as HTMLSelectElement;
  const exportCard = h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Exporter'),
    h('label', { class: 'field' }, 'Format', fmtSel),
    h('div', { class: 'row' },
      button('Exporter / partager', async () => { const f = fmtSel.value as Fmt; const { data, type } = await encodeMesh(current, f, rec.name); try { toast(`${safeFileName(rec.name, f)} : ${await shareOrDownload(safeFileName(rec.name, f), data, type)}`, 'ok'); } catch (e) { toast((e as Error).message, 'error'); } }, 'primary'),
      button('Enregistrer dans la bibliothèque', async () => { await save(false); }, ''),
      button('Enregistrer une copie', async () => { await save(true); }, 'ghost')));
  async function save(copy: boolean) {
    const bb = boundingBox(current);
    const r: ScanRecord = { ...rec, id: copy ? Date.now().toString(36) : rec.id, name: copy ? (await promptDialog('Nom de la copie', 'Nom :', rec.name + ' (copie)')) ?? rec.name + ' (copie)' : rec.name, created: Date.now(), dims: [bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]], triangles: current.indices.length / 3, watertight: meshHealth(current).watertight, volume: Math.abs(meshVolume(current)), thumb: meshThumbnail(current), sessionId: copy ? undefined : rec.sessionId };
    await scans.putMesh(r.id, new Blob([writeSTL(current) as BlobPart], { type: 'model/stl' })); await scans.put(r); if (!copy) Object.assign(rec, r); dirty = false; toast('Enregistré dans la bibliothèque', 'ok');
  }

  const viewBtns = h('div', { class: 'row' }, (['iso', 'face', 'dessus', 'droite'] as const).map((p) => button({ iso: 'Iso', face: 'Face', dessus: 'Dessus', droite: 'Côté' }[p], () => viewer.view(p), 'small ghost')),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: true, on: { change: (e: Event) => viewer.setShowBox((e.target as HTMLInputElement).checked) } }), 'Boîte'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', on: { change: (e: Event) => viewer.setWireframe((e.target as HTMLInputElement).checked) } }), 'Filaire'));
  renderHealth(); sync(); updClip();
  const el = h('div', null, viewer.el, viewBtns,
    h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Mesure et échelle'), measureBtn, measureOut,
      h('div', { class: 'grid2' }, real.f, h('div', { style: 'align-self:end;margin-bottom:10px' }, scaleBtn)),
      h('p', { class: 'muted' }, 'Si vous connaissez une longueur de la pièce (pied à coulisse), mesurez-la ici puis saisissez sa vraie valeur : tout le modèle est mis à l’échelle.')),
    h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Plan de coupe (affichage)'), h('label', { class: 'check' }, clipOn, 'Afficher la coupe'), h('div', { class: 'grid2' }, h('label', { class: 'field' }, 'Axe', clipAx), h('label', { class: 'check', style: 'align-self:end' }, clipFlip, 'Inverser')), clipRange, clipLabel),
    healthBox, edit, exportCard);
  return { el, destroy() { viewer.dispose(); if (dirty) toast('Modifications non enregistrées dans la bibliothèque.', 'info'); void confirmDialog; } };
}
