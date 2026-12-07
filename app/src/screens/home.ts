import { h, button, fmt } from '../lib/dom';
import { calibrations, sessions, scans, settings } from '../lib/storage';
import type { Mounted } from '../main';

export default async function home(): Promise<Mounted> {
  const [cal, ses, sc, st] = await Promise.all([calibrations.list(), sessions.list(), scans.list(), settings.get()]);
  const step = (n: number, done: boolean, title: string, body: Node[], actions: Node[]) =>
    h('div', { class: 'card step' + (done ? ' done' : '') }, h('div', { class: 'num' }, done ? '✓' : String(n)), h('div', { class: 'body' }, h('h3', { style: 'margin-top:0' }, title), ...body, h('div', { class: 'row' }, ...actions)));
  const pending = ses.filter((s) => !sc.some((x) => x.sessionId === s.id));
  const el = h('div', null,
    h('p', null, 'Posez la pièce sur la planche imprimée, filmez-la en tournant autour (ou faites tourner le plateau), et obtenez un fichier STL à l’échelle réelle. Tout se passe sur ce téléphone, sans Internet.'),
    step(1, cal.length > 0, 'Étalonner la caméra', [h('p', { class: 'muted' }, cal.length ? `${cal.length} étalonnage(s) enregistré(s) (dernier : ${cal[0].width}×${cal[0].height}, erreur ${fmt(cal[0].rms)} px). À refaire si vous changez de résolution ou de mode photo/vidéo.` : 'À faire une seule fois par résolution et par mode (photo / vidéo) : 15 à 25 vues d’une mire ChArUco imprimée. Indispensable pour des cotes justes.')],
      [button(cal.length ? 'Refaire / ajouter un étalonnage' : 'Commencer l’étalonnage', () => { location.hash = '#/calibration'; }, cal.length ? '' : 'primary')]),
    step(2, st.printScale !== 1 || false, 'Imprimer la planche de repères', [h('p', { class: 'muted' }, 'Planche podium (disque Ø150 mm) ou A4. Imprimez à 100 %, vérifiez le carré témoin de 50 mm.')],
      [button('Ouvrir la planche (PDF)', () => { location.hash = '#/planche'; }), button('Conseils', () => { location.hash = '#/conseils'; }, 'ghost')]),
    step(3, false, 'Capturer la pièce', [h('p', { class: 'muted' }, 'Caméra en direct avec contrôle de netteté, couverture et vitesse de rotation ; ou import d’une vidéo / de photos déjà prises.')],
      [button('Capturer avec la caméra', () => { location.hash = '#/capture'; }, 'primary'), button('Importer vidéo / photos', () => { location.hash = '#/import'; })]),
    pending.length ? h('div', { class: 'card warn' }, h('h3', { style: 'margin-top:0' }, 'Captures à traiter'),
      pending.slice(0, 4).map((s) => h('div', { class: 'row' }, h('div', { class: 'grow' }, h('b', null, s.name), h('div', { class: 'muted' }, `${s.frames.length} image(s) — ${new Date(s.created).toLocaleString('fr-FR')}`)),
        button('Traiter', () => { location.hash = `#/traitement/${s.id}`; }, 'small primary'), button('Reprendre la capture', () => { location.hash = `#/capture?session=${s.id}`; }, 'small')))) : null,
    step(4, sc.length > 0, 'Résultat, édition, export', [h('p', { class: 'muted' }, sc.length ? `${sc.length} scan(s) dans la bibliothèque.` : 'Visionneuse avec cotes et mesures, édition (trous, coupe, jeu, miroir), puis export STL / 3MF / OBJ / PLY.')],
      [button('Ouvrir la bibliothèque', () => { location.hash = '#/bibliotheque'; }, sc.length ? '' : 'ghost'), button('Outils', () => { location.hash = '#/outils'; }, 'ghost')]));
  return { el };
}
