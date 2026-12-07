import { h, toast, confirmDialog, fmt, button } from '../lib/dom';
import { settings, calibrations, storageEstimate, storageBackend, kv, blobs, requestPersistence } from '../lib/storage';
import { Voice } from '../lib/camera';
import type { Mounted } from '../main';

export default async function settingsScreen(): Promise<Mounted> {
  const s = await settings.get();
  const est = await storageEstimate();
  const backend = await storageBackend();
  const persisted = await (navigator.storage?.persisted?.() ?? Promise.resolve(false));
  const calibs = await calibrations.list();
  const save = async (p: Partial<typeof s>) => { await settings.set(p); toast('Réglage enregistré', 'ok', 1500); };

  const scale = h('input', { type: 'number', step: '0.1', min: '40', max: '60', value: String(+(s.printScale * 50).toFixed(2)), class: 'input', inputMode: 'decimal', 'aria-label': 'Taille mesurée du carré témoin (mm)' }) as HTMLInputElement;
  const el = h('div', null,
    h('div', { class: 'card' }, h('h3', null, 'Échelle d’impression de la planche'),
      h('p', { class: 'muted' }, 'Mesurez à la règle le carré témoin de 50 mm de la page 2 du PDF. S’il mesure autre chose que 50 mm, saisissez la valeur mesurée : les dimensions sont corrigées automatiquement.'),
      h('label', { class: 'field' }, 'Carré témoin mesuré (mm)', scale),
      button('Enregistrer', () => { const v = parseFloat(scale.value.replace(',', '.')); if (!(v > 40 && v < 60)) { toast('Valeur invalide (entre 40 et 60 mm).', 'error'); return; } save({ printScale: v / 50 }); }, 'primary')),
    h('div', { class: 'card' }, h('h3', null, 'Planche'),
      h('label', { class: 'field' }, 'Modèle de planche',
        (() => { const sel = h('select', { class: 'input', on: { change: (e: Event) => save({ boardKind: (e.target as HTMLSelectElement).value as 'ring' | 'a4' }) } },
          h('option', { value: 'ring', selected: s.boardKind === 'ring' }, 'Podium : disque Ø150 mm, anneau de 16 repères'),
          h('option', { value: 'a4', selected: s.boardKind === 'a4' }, 'Feuille A4 : repères sur le pourtour')); return sel; })()),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.tint, on: { change: (e: Event) => save({ tint: (e.target as HTMLInputElement).checked }) } }), 'Zone centrale colorée (imprimer en couleur) — recommandé pour les pièces blanches/claires'),
      h('label', { class: 'field' }, 'Hauteur maximale de la pièce (mm)', h('input', { type: 'number', min: '10', max: '300', value: String(s.maxHeight), class: 'input', on: { change: (e: Event) => save({ maxHeight: Math.max(10, Math.min(300, +(e.target as HTMLInputElement).value || 120)) }) } }))),
    h('div', { class: 'card' }, h('h3', null, 'Capture'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.voice, disabled: !Voice.supported(), on: { change: (e: Event) => save({ voice: (e.target as HTMLInputElement).checked }) } }), 'Guidage vocal en français' + (Voice.supported() ? '' : ' (non disponible sur ce navigateur)'))),
    h('div', { class: 'card' }, h('h3', null, 'Affichage'),
      (() => { const sel = h('select', { class: 'input', 'aria-label': 'Thème', on: { change: async (e: Event) => { const t = (e.target as HTMLSelectElement).value as 'auto' | 'dark' | 'light'; await save({ theme: t }); document.documentElement.dataset.theme = t; } } },
        h('option', { value: 'auto', selected: s.theme === 'auto' }, 'Automatique (système)'), h('option', { value: 'dark', selected: s.theme === 'dark' }, 'Sombre'), h('option', { value: 'light', selected: s.theme === 'light' }, 'Clair')); return sel; })()),
    h('div', { class: 'card' }, h('h3', null, 'Stockage'),
      h('p', null, `Stockage des fichiers : ${backend}. Stockage persistant : `, h('span', { class: 'badge ' + (persisted ? 'ok' : 'warn') }, persisted ? 'accordé' : 'non garanti')),
      est ? h('p', null, `Utilisé : ${fmt(est.usage / 1e6, 1)} Mo sur ${fmt(est.quota / 1e6, 0)} Mo disponibles.`) : null,
      persisted ? null : button('Demander le stockage persistant', async () => { toast((await requestPersistence()) ? 'Stockage persistant accordé' : 'Refusé par le navigateur (installez l’appli sur l’écran d’accueil)', 'info'); }, 'small'),
      h('p', { class: 'muted' }, 'Tout reste sur cet appareil : aucune donnée n’est envoyée sur Internet.')),
    h('div', { class: 'card' }, h('h3', null, 'Étalonnages enregistrés'),
      calibs.length ? h('table', null, h('thead', null, h('tr', null, ['Résolution', 'Mode', 'RMS (px)', 'Focale (px)', ''].map((x) => h('th', null, x)))),
        h('tbody', null, calibs.map((c) => h('tr', null, h('td', null, `${c.width}×${c.height}`), h('td', null, c.mode === 'photo' ? 'photo' : 'vidéo'), h('td', { class: 'num' }, fmt(c.rms)), h('td', { class: 'num' }, fmt(c.K.fx, 1)),
          h('td', null, button('Supprimer', async () => { if (await confirmDialog('Supprimer cet étalonnage ?', 'Vous devrez le refaire pour cette résolution.', 'Supprimer')) { await calibrations.del(c.key); location.reload(); } }, 'small danger')))))) : h('p', { class: 'muted' }, 'Aucun étalonnage pour l’instant.')),
    h('div', { class: 'card err' }, h('h3', null, 'Zone dangereuse'),
      button('Tout effacer (scans, captures, réglages)', async () => { if (await confirmDialog('Tout effacer ?', 'Cette action supprime définitivement toutes les données de l’application sur cet appareil.', 'Tout effacer')) { for (const k of await kv.keys('')) await kv.del(k); await blobs.delPrefix('sessions'); await blobs.delPrefix('scans'); toast('Données effacées', 'ok'); location.hash = '#/accueil'; location.reload(); } }, 'danger')),
    h('p', { class: 'muted' }, 'Scanner 3D — traitement 100 % local. Licences des composants : fichier THIRD_PARTY_LICENSES.txt du dépôt.'));
  return { el };
}
