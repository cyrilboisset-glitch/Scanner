import { h, button, fmt, toast } from '../lib/dom';
import { scans } from '../lib/storage';
import { readSTL } from '@core/io';
import { footprintRect, sliceDiameter } from '@core/mesh/measure';
import { boundingBox, type TriMesh } from '@core/mesh/mesh';
import { TEST_CUBE, TEST_STEPPED } from '@core/mesh/testparts';
import type { Mounted } from '../main';

interface Row { label: string; nominal: number; caliper: number | null; scan: number | null }

export default async function selftest(): Promise<Mounted> {
  const list = await scans.list();
  const sel = h('select', { class: 'input', 'aria-label': 'Scan à évaluer' }, list.map((s) => h('option', { value: s.id }, s.name))) as HTMLSelectElement;
  const kind = h('select', { class: 'input', 'aria-label': 'Pièce' }, h('option', { value: 'cube' }, 'Cube de 30 mm'), h('option', { value: 'cyl' }, 'Cylindre étagé')) as HTMLSelectElement;
  const inputs = h('div'); const out = h('div');
  let rows: Row[] = [];
  const fields: HTMLInputElement[] = [];
  function build() {
    fields.length = 0;
    const defs = kind.value === 'cube'
      ? [`Longueur (mm)`, `Largeur (mm)`, `Hauteur (mm)`].map((l) => ({ label: l, nominal: TEST_CUBE.side }))
      : [...TEST_STEPPED.slices.map((s) => ({ label: `Diamètre à z = ${s.z} mm`, nominal: s.d })), { label: 'Hauteur totale', nominal: TEST_STEPPED.height }];
    rows = defs.map((d) => ({ ...d, caliper: null, scan: null }));
    inputs.replaceChildren(h('p', { class: 'muted' }, 'Mesurez la pièce imprimée au pied à coulisse (en laissant vide, la cote théorique est utilisée).'),
      ...defs.map((d, i) => { const inp = h('input', { type: 'number', step: '0.01', class: 'input', placeholder: `${fmt(d.nominal, 2)} (théorique)`, inputMode: 'decimal', 'aria-label': d.label }) as HTMLInputElement; fields.push(inp); return h('label', { class: 'field' }, d.label + ' — mesurée', inp); }));
  }
  kind.addEventListener('change', build); build();

  async function run() {
    const id = sel.value; const b = id ? await scans.mesh(id) : null;
    if (!b) { toast('Choisissez un scan.', 'error'); return; }
    const m: TriMesh = readSTL(new Uint8Array(await b.arrayBuffer()));
    if (kind.value === 'cube') {
      const r = footprintRect(m); rows[0].scan = r.length; rows[1].scan = r.width; rows[2].scan = r.height;
    } else {
      TEST_STEPPED.slices.forEach((s, i) => { rows[i].scan = sliceDiameter(m, s.z)?.diameter ?? null; });
      const bb = boundingBox(m); rows[rows.length - 1].scan = bb.max[2] - bb.min[2];
    }
    rows.forEach((r, i) => { const v = parseFloat(fields[i].value.replace(',', '.')); r.caliper = Number.isFinite(v) ? v : r.nominal; });
    const errs = rows.map((r) => (r.scan === null ? NaN : r.scan - r.caliper!)).filter(Number.isFinite);
    const maxAbs = Math.max(...errs.map(Math.abs)), meanAbs = errs.reduce((a, c) => a + Math.abs(c), 0) / errs.length;
    const verdict = maxAbs < 0.5 ? ['ok', 'Très bon : écarts inférieurs à 0,5 mm'] : maxAbs < 1 ? ['warn', 'Correct : écarts inférieurs à 1 mm'] : ['err', 'À améliorer : voir les conseils ci-dessous'];
    out.replaceChildren(h('div', { class: 'card ' + (verdict[0] === 'ok' ? 'okc' : verdict[0] === 'warn' ? 'warn' : 'err') }, h('h3', { style: 'margin-top:0' }, 'Résultat ', h('span', { class: 'badge ' + verdict[0] }, verdict[1])),
      h('table', null, h('thead', null, h('tr', null, ['Cote', 'Mesurée', 'Scan', 'Écart'].map((t) => h('th', { class: t === 'Cote' ? '' : 'num' }, t)))),
        h('tbody', null, rows.map((r) => h('tr', null, h('td', null, r.label), h('td', { class: 'num' }, fmt(r.caliper!, 2)), h('td', { class: 'num' }, r.scan === null ? 'n/d' : fmt(r.scan, 2)), h('td', { class: 'num' }, r.scan === null ? '—' : (r.scan - r.caliper! >= 0 ? '+' : '') + fmt(r.scan - r.caliper!, 2)))))),
      h('p', null, `Écart moyen ${fmt(meanAbs, 2)} mm — écart maximal ${fmt(maxAbs, 2)} mm.`),
      h('ul', { class: 'tight' },
        h('li', null, 'Tous les écarts dans le même sens (ex. + 0,7 mm) : mesurez une cote et corrigez l’échelle dans la visionneuse, ou vérifiez l’échelle d’impression de la planche (Réglages).'),
        h('li', null, 'Hauteur trop grande : prenez plus de vues hautes (60–80°) ; la face du dessus est surestimée avec des vues basses.'),
        h('li', null, 'Cotes irrégulières : améliorez la lumière diffuse, refaites l’étalonnage à cette résolution, vérifiez la netteté.'))));
  }
  const el = h('div', null,
    h('div', { class: 'card' }, h('ol', { class: 'tight' }, h('li', null, 'Imprimez une ', h('a', { href: '#/pieces-test' }, 'pièce de test'), ' et mesurez-la au pied à coulisse.'), h('li', null, 'Scannez-la avec l’application (capture ou import) : le scan arrive dans la bibliothèque.'), h('li', null, 'Choisissez-le ici : les cotes du scan sont comparées à vos mesures.'))),
    list.length ? h('div', { class: 'card' }, h('label', { class: 'field' }, 'Scan', sel), h('label', { class: 'field' }, 'Pièce de test', kind), inputs, button('Comparer', run, 'primary')) : h('div', { class: 'card warn' }, 'Aucun scan dans la bibliothèque. Scannez d’abord une pièce de test.'),
    out);
  return { el };
}
