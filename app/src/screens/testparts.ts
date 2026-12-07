import { h, button, toast, shareOrDownload, fmt } from '../lib/dom';
import { ensureManifold } from '../lib/manifoldMain';
import { makeTestCube, makeSteppedCylinder, TEST_STEPPED } from '@core/mesh/testparts';
import { writeSTL, write3MF, safeFileName } from '@core/io';
import { meshThumbnail } from '../lib/thumb';
import { meshHealth } from '@core/mesh/clean';
import type { TriMesh } from '@core/mesh/mesh';
import type { Mounted } from '../main';

export default async function testparts(): Promise<Mounted> {
  await ensureManifold();
  const parts: { key: string; name: string; mesh: TriMesh; spec: string[] }[] = [
    { key: 'cube', name: 'Cube de test 30 mm', mesh: makeTestCube(30), spec: ['Cube de 30,00 × 30,00 × 30,00 mm', 'Sert à vérifier les cotes X, Y, Z et l’équerrage'] },
    { key: 'cylindre', name: 'Cylindre étagé à trous', mesh: makeSteppedCylinder(), spec: [`Étages Ø${TEST_STEPPED.steps.map((s) => s.d).join(' / Ø')} mm, hauteur ${TEST_STEPPED.height} mm (10 mm par étage)`, `Trou traversant Ø${TEST_STEPPED.throughHole.d} mm en X à z = ${TEST_STEPPED.throughHole.z} mm`, `Trou borgne Ø${TEST_STEPPED.blindHole.d} mm, profondeur ${TEST_STEPPED.blindHole.depth} mm, par le dessus`] },
  ];
  const el = h('div', null,
    h('p', null, 'Imprimez ces pièces, mesurez-les au pied à coulisse, puis scannez-les : l’assistant de précision compare le scan à vos mesures. (L’imprimante a aussi ses propres écarts : c’est pourquoi on compare au pied à coulisse, pas aux cotes théoriques.)'),
    parts.map((p) => { const hl = meshHealth(p.mesh); return h('div', { class: 'card' }, h('div', { class: 'row' }, h('img', { src: meshThumbnail(p.mesh, 140), alt: p.name, style: 'width:120px;border-radius:10px' }), h('div', { class: 'grow' }, h('h3', { style: 'margin-top:0' }, p.name), h('ul', { class: 'tight' }, p.spec.map((s) => h('li', null, s))), h('span', { class: 'badge ' + (hl.watertight ? 'ok' : 'err') }, hl.watertight ? 'étanche' : 'erreur'), h('span', { class: 'muted' }, ` volume ${fmt(hl.volume / 1000, 2)} cm³`))),
      h('div', { class: 'row' }, button('Télécharger STL', async () => toast(await shareOrDownload(safeFileName(p.name, 'stl'), writeSTL(p.mesh), 'model/stl'), 'ok'), 'primary'), button('3MF', async () => toast(await shareOrDownload(safeFileName(p.name, '3mf'), write3MF(p.mesh, p.name), 'model/3mf'), 'ok'))),
      h('p', { class: 'muted' }, 'Conseils : hauteur de couche 0,2 mm, 3 parois, sans support, posé sur la face plate. Laissez refroidir avant de mesurer.')); }),
    h('a', { class: 'btn primary', href: '#/autotest' }, 'Aller au test de précision'));
  return { el };
}
