import { h, button, download, shareOrDownload, toast } from '../lib/dom';
import { makeBoardPdf, ZONE_TINT } from '@core/pdf/boardsPdf';
import { boardBlackQuads, getBoard, type BoardKind } from '@core/aruco/board';
import { settings } from '../lib/storage';
import type { Mounted } from '../main';

function previewCanvas(kind: BoardKind, tint: boolean): HTMLCanvasElement {
  const b = getBoard(kind);
  const c = document.createElement('canvas'); c.width = 420; c.height = 420; c.style.cssText = 'width:100%;max-width:420px;background:#fff;border-radius:10px';
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, 420, 420);
  const ext = b.paper.shape === 'disc' ? b.paper.radius : Math.max(b.paper.width, b.paper.height) / 2;
  const k = 200 / ext;
  if (tint && b.kind !== 'charuco') { g.fillStyle = `rgb(${ZONE_TINT.map((v) => Math.round(v * 255)).join(',')})`; g.beginPath(); if (b.zone.shape === 'disc') g.arc(210, 210, b.zone.radius * k, 0, 7); else g.rect(210 - b.zone.hx * k, 210 - b.zone.hy * k, 2 * b.zone.hx * k, 2 * b.zone.hy * k); g.fill(); }
  if (b.paper.shape === 'disc') { g.strokeStyle = '#999'; g.setLineDash([4, 4]); g.beginPath(); g.arc(210, 210, b.paper.radius * k, 0, 7); g.stroke(); g.setLineDash([]); }
  g.fillStyle = '#000';
  for (const q of boardBlackQuads(b)) { g.beginPath(); for (let i = 0; i < 4; i++) { const x = 210 + q[2 * i] * k, y = 210 - q[2 * i + 1] * k; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.closePath(); g.fill(); }
  return c;
}

export default async function boardScreen(): Promise<Mounted> {
  const s = await settings.get();
  let kind = s.boardKind as BoardKind;
  let tint = s.tint;
  const preview = h('div', { class: 'row' });
  const refresh = () => { preview.replaceChildren(previewCanvas(kind, tint)); };
  const names: Record<BoardKind, string> = { ring: 'Podium (disque Ø150 mm)', a4: 'Feuille A4', charuco: 'Mire d’étalonnage ChArUco' };
  const info = h('p', { class: 'muted' });
  const updateInfo = () => { info.textContent = kind === 'ring' ? '16 repères de 14 mm sur un anneau de rayon 60 mm ; zone libre centrale Ø90 mm. Page 2 : carré témoin 50 mm et règle graduée. Découpez le disque et collez-le sur le plateau.' : kind === 'a4' ? '30 repères de 20 mm sur le pourtour de la feuille ; zone libre centrale. Posez la feuille bien à plat.' : 'Mire 7×10 cases de 25 mm : à imprimer une seule fois, coller sur un support rigide et plan (carton plume, plaque) pour l’étalonnage.'; };
  const sel = h('select', { class: 'input', 'aria-label': 'Modèle', on: { change: () => { kind = sel.value as BoardKind; refresh(); updateInfo(); tintRow.classList.toggle('hide', kind === 'charuco'); } } },
    (['ring', 'a4', 'charuco'] as BoardKind[]).map((k) => h('option', { value: k, selected: k === kind }, names[k]))) as HTMLSelectElement;
  const tintBox = h('input', { type: 'checkbox', checked: tint, on: { change: () => { tint = tintBox.checked; refresh(); settings.set({ tint }); } } }) as HTMLInputElement;
  const tintRow = h('label', { class: 'check' }, tintBox, 'Zone centrale colorée (impression couleur ; recommandé pour pièces blanches)');
  const make = () => { const b = getBoard(kind); return makeBoardPdf(b, { tint: tint && kind !== 'charuco' ? ZONE_TINT : null }); };
  const fname = () => `planche-${kind === 'ring' ? 'podium' : kind === 'a4' ? 'A4' : 'etalonnage-charuco'}.pdf`;
  const remember = () => { if (kind !== 'charuco') settings.set({ boardKind: kind }); };
  refresh(); updateInfo(); tintRow.classList.toggle('hide', kind === 'charuco');
  const el = h('div', null,
    h('div', { class: 'card' },
      h('label', { class: 'field' }, 'Modèle de planche', sel), info, preview, tintRow,
      h('div', { class: 'row' },
        button('Télécharger le PDF', () => { download(fname(), make(), 'application/pdf'); remember(); }, 'primary'),
        button('Ouvrir / partager', async () => { try { toast(`PDF ${await shareOrDownload(fname(), make(), 'application/pdf')}`, 'ok'); remember(); } catch (e) { toast((e as Error).message, 'error'); } }))),
    h('div', { class: 'card warn' }, h('h3', { style: 'margin-top:0' }, 'Impression : le point critique'),
      h('ul', { class: 'tight' },
        h('li', null, 'Imprimez à ', h('b', null, '100 % / taille réelle'), ' (« Réel », « Aucune mise à l’échelle »). Jamais « Ajuster à la page ».'),
        h('li', null, 'Papier blanc mat (pas de papier photo brillant). Planche collée à plat.'),
        h('li', null, 'Mesurez le carré de 50 mm de la page 2 à la règle : s’il fait autre chose, saisissez la valeur dans ', h('a', { href: '#/reglages' }, 'Réglages → Échelle d’impression'), '.'))),
    h('div', { class: 'row' }, h('a', { class: 'btn', href: '#/calibration' }, 'Aller à l’étalonnage'), h('a', { class: 'btn', href: '#/capture' }, 'Aller à la capture')));
  return { el };
}
