import { h } from '../lib/dom';
import type { Mounted } from '../main';

export const TIPS: { title: string; items: string[] }[] = [
  { title: 'Lumière', items: [
    'Lumière douce et diffuse, venant de plusieurs côtés (fenêtre voilée, ciel couvert, deux lampes avec papier calque). Évitez le flash et un spot unique : les ombres dures collent à la pièce et fausseraient la forme.',
    'Pas d’ombre portée nette sur la planche. Pas de reflets directs de lampe sur la pièce.',
    'Gardez la même lumière pendant toute la capture (pas de nuage qui passe, pas de lampe qu’on allume).',
  ] },
  { title: 'Fond et planche', items: [
    'Posez la planche sur une surface unie, mate, plus sombre que la planche si possible, sans motif (pas de nappe à carreaux, pas de journal).',
    'Imprimez à 100 % (taille réelle, « sans mise à l’échelle ») sur papier blanc mat, puis vérifiez le carré témoin de 50 mm à la règle.',
    'Collez la planche à plat (carton, plateau) : une feuille gondolée fausse l’échelle.',
    'La pièce est posée au centre, sans recouvrir les repères. Si la pièce est blanche ou claire, imprimez la planche avec « zone colorée » (réglage) : le détourage est bien plus fiable.',
  ] },
  { title: 'Pièces brillantes, noires, transparentes', items: [
    'Brillant, métal poli, transparent, très noir : la reconstruction par images échoue sur les reflets. Poudrez légèrement la pièce de talc ou de fécule, ou utilisez un spray matifiant (spray de scan, shampooing sec) en fine couche.',
    'Une couche trop épaisse ajoute de la matière : visez un voile uniforme (≈ 0,01–0,03 mm).',
    'Les creux profonds, les trous étroits et les surfaces concaves ne sont pas visibles depuis l’extérieur : ils seront comblés. Mesurez-les au pied à coulisse et percez-les au besoin dans l’éditeur.',
  ] },
  { title: 'Prise de vue', items: [
    'Trépied ou appui stable. Distance : la planche entière dans l’image, la pièce la plus grande possible. Évitez le zoom numérique.',
    'Podium (plateau tournant) : tournez doucement et régulièrement, environ 15 à 20 °/s (un tour en 20 s), sans à-coups. Faites 3 tours à des hauteurs différentes (≈ 15–20°, 40° et 65° au-dessus du plan). Le tour bas est le plus important pour la hauteur de la pièce.',
    'Main levée : tournez autour de la planche à vitesse modérée, en gardant au moins 3 repères visibles, et variez la hauteur (bas, moyen, haut).',
    'Verrouillez la mise au point, l’exposition et la balance des blancs (bouton « Verrouiller »), sinon l’image « respire » et la netteté varie.',
    'Visez 30 à 60 images nettes bien réparties. Le jauge « dôme » indique ce qui manque.',
  ] },
  { title: 'Précision attendue', items: [
    'Le dessus d’une pièce plate est surestimé d’environ la demi-largeur × tan(élévation la plus basse) : plus le tour bas est rasant (15–20°), plus la hauteur est juste.',
    'Mesurez toujours une cote connue avec le « Test de précision » (outils) et corrigez l’échelle au besoin dans la visionneuse.',
  ] },
];

export default function tips(): Mounted {
  return { el: h('div', null,
    h('p', null, 'Quelques réglages simples font la différence entre un scan propre et un scan inutilisable.'),
    TIPS.map((t) => h('div', { class: 'card' }, h('h3', null, t.title), h('ul', { class: 'tight' }, t.items.map((i) => h('li', null, i))))),
    h('a', { class: 'btn primary', href: '#/accueil' }, 'Retour à l’accueil')) };
}
