import { h } from '../lib/dom';
import type { Mounted } from '../main';

export default function tools(): Mounted {
  const item = (href: string, title: string, desc: string) => h('a', { class: 'card', href, style: 'display:block;text-decoration:none;color:inherit' }, h('h3', { style: 'margin-top:0' }, title), h('p', { class: 'muted', style: 'margin-bottom:0' }, desc));
  return { el: h('div', null,
    item('#/convertisseur', 'Convertisseur de fichiers 3D', 'GLB / glTF / OBJ / PLY / STL → STL à la bonne échelle, avec réparation.'),
    item('#/pieces-test', 'Pièces de test imprimables', 'Cube 30 mm et cylindre étagé à trous : pour vérifier votre imprimante et la précision du scan.'),
    item('#/autotest', 'Test de précision (assistant)', 'Scannez la pièce de test puis comparez les cotes mesurées aux cotes connues.'),
    item('#/planche', 'Planches de repères (PDF)', 'Podium, A4, mire d’étalonnage ChArUco, carré témoin 50 mm.'),
    item('#/conseils', 'Conseils de capture', 'Lumière, fond, pièces brillantes, vitesse de rotation.'),
    item('#/import', 'Importer vidéo / photos', 'Traiter une vidéo ou des photos déjà prises.'),
    item('#/reglages', 'Réglages', 'Échelle d’impression, zone colorée, guidage vocal, stockage.')) };
}
