# Check-list de validation terrain — Xiaomi 14T (Chrome Android)

Tout ce que l'environnement de développement ne peut pas vérifier : caméra réelle, verrouillage de focus, performances et mémoire du téléphone, qualité réelle des scans. Cochez chaque ligne et notez la valeur constatée. **Renvoyez ce tableau rempli** : il servira à corriger les seuils (vitesse de rotation, tolérances, préréglages).

Matériel : planche podium + planche ChArUco imprimées à 100 %, règle/pied à coulisse, trépied, plateau tournant, cube de test 30 mm et cylindre étagé imprimés, lumière diffuse.

## A. Installation et hors ligne
| # | Test | Attendu | Constaté |
|---|---|---|---|
| A1 | Ouvrir l'adresse dans Chrome → « Installer l'application » | icône sur l'écran d'accueil, ouverture plein écran | ☐ |
| A2 | Mode avion, relancer l'application installée | l'application s'ouvre, tous les écrans accessibles | ☐ |
| A3 | Réglages → stockage « persistant » | accordé (sinon : noter le message) | ☐ |
| A4 | Réglages : espace utilisé / disponible | valeurs plausibles | ☐ |

## B. Caméra
| # | Test | Attendu | Constaté |
|---|---|---|---|
| B1 | Étalonnage → Démarrer, résolution « maximale », source « flux vidéo » | résolution affichée = ? (noter, ex. 3840×2160) | ☐ |
| B2 | Idem source « photos haute résolution » | résolution photo affichée = ? (ex. 4000×3000 ou plus) ; sinon message « non disponible » | ☐ |
| B3 | Bouton « Verrouiller mise au point / exposition » | liste des verrous appliqués / non disponibles (**recopier le texte affiché**) | ☐ |
| B4 | Après verrouillage, l'image ne « respire » plus (exposition/focus stables) | oui / non | ☐ |
| B5 | Zoom optique : curseur présent ? | oui/non — laisser à 1× | ☐ |
| B6 | Objectif utilisé (principal 1×) | principal ; noter si l'application bascule sur un autre | ☐ |

## C. Étalonnage (par résolution et mode)
| # | Test | Attendu | Constaté |
|---|---|---|---|
| C1 | Étalonner en vidéo à la résolution B1 (15–25 vues) | RMS < 0,5 px (bon), < 1 px (acceptable) ; focale ≈ ? px | RMS = ____ f = ____ |
| C2 | Refaire l'étalonnage une 2ᵉ fois | focale reproductible à ±0,5 % | f2 = ____ |
| C3 | Étalonner en mode photo (si B2 disponible) | enregistré séparément | RMS = ____ |
| C4 | Scanner dans un mode non étalonné | avertissement visible | ☐ |

## D. Impression de la planche
| # | Test | Attendu | Constaté |
|---|---|---|---|
| D1 | Carré témoin 50 mm (page 2) | mesure à la règle | ____ mm |
| D2 | Saisir D1 dans Réglages → Échelle d'impression | cotes corrigées d'autant | ☐ |
| D3 | Règle graduée de la page 2 | cohérente avec la règle | ☐ |

## E. Capture
| # | Test | Attendu | Constaté |
|---|---|---|---|
| E1 | Podium, trépied, tour lent (~20 s) | repères détectés (≥ 6), erreur de reprojection < 0,6 px, vitesse affichée plausible | ☐ vitesse affichée ____ °/s |
| E2 | Vitesse trop élevée (tour en 8 s) | message « Trop vite » et prises suspendues | ☐ |
| E3 | 3 tours (15–20°, 40°, 65°) | jauge dôme couvre les 3 anneaux ; 40–120 images | nb = ____ |
| E4 | Interrompre (changer d'application / verrouiller l'écran), revenir, « Reprendre la capture » | images déjà prises conservées | ☐ |
| E5 | Vidéo de secours activée | fichier présent dans la bibliothèque (taille ?) | ____ Mo |
| E6 | Guidage vocal activé | phrases en français audibles | ☐ |
| E7 | Mode main levée (tour de la pièce) | prise auto, guidage de hauteur | ☐ |
| E8 | Température / autonomie après 5 min de capture | pas d'arrêt de la caméra | ☐ |

## F. Import
| # | Test | Attendu | Constaté |
|---|---|---|---|
| F1 | Vidéo MP4 filmée avec l'appareil photo du téléphone, importée | extraction de 100 images, traitement possible | ☐ |
| F2 | 30–60 photos (même taille) importées | traitement possible, étalonnage « photo » utilisé | ☐ |
| F3 | Photos de tailles différentes | refus avec message explicite | ☐ |

## G. Traitement (temps et mémoire)
| # | Test | Attendu | Constaté |
|---|---|---|---|
| G1 | Préréglage Rapide, 40 images | résultat sans plantage | temps = ____ s |
| G2 | Standard, 60 images | idem | temps = ____ s |
| G3 | Fin, 60 images | idem ou message mémoire clair | temps = ____ s / plantage ? |
| G4 | Annuler en cours de traitement | retour immédiat, aucune fuite visible | ☐ |

## H. Précision (le test qui compte)
Cube 30 mm imprimé : mesurez-le au pied à coulisse sur 3 cotes (moyenne de 3 mesures par cote).
| # | Cote | Pied à coulisse | Scan (visionneuse) | Écart |
|---|---|---|---|---|
| H1 | Longueur X | | | |
| H2 | Largeur Y | | | |
| H3 | Hauteur Z | | | |
| H4 | Cylindre Ø40 / Ø30 / Ø20 (z = 5 / 11 / 21) | | | |
| H5 | Test de précision (Outils) : écart moyen / max | | | |
| H6 | Planche blanche vs zone colorée : écart | | | |
| H7 | Pièce brillante avec/sans talc | | | |

Seuils visés : écart < 0,5 mm sur les cotes horizontales, hauteur surestimée de quelques mm si pas de tour bas (≤ 20°).

## I. Édition, export, slicer
| # | Test | Attendu | Constaté |
|---|---|---|---|
| I1 | Rapport de santé : étanche | « prêt à imprimer » | ☐ |
| I2 | Mesure 2 points + correction d'échelle par pied à coulisse | échelle appliquée, cotes mises à jour | ☐ |
| I3 | Trou Ø4 sur une face, coupe plane, jeu +0,2, miroir, annuler/rétablir | maillage reste valide | ☐ |
| I4 | Exporter en STL via la feuille de partage vers le slicer / le cloud | le fichier s'ouvre, dimensions correctes | ☐ |
| I5 | Export 3MF, OBJ, PLY | s'ouvrent dans le slicer | ☐ |
| I6 | Convertisseur : un GLB du commerce | STL à la bonne échelle | ☐ |
| I7 | Bibliothèque : renommer, supprimer, exporter/importer un paquet de capture sur un 2ᵉ appareil | OK | ☐ |

## J. Impression finale
| # | Test | Constaté |
|---|---|---|
| J1 | Imprimer le scan ; comparer aux cotes de la pièce d'origine | écart = ____ mm |

## K. Spécifique à l'APK Android
| # | Test | Attendu | Constaté |
|---|---|---|---|
| K1 | Installer `scan3d.apk` | Installation OK (autoriser les sources inconnues), icône « Scan 3D » | |
| K2 | Premier lancement → Étalonner → « Démarrer la caméra » | Demande d'autorisation caméra Android, flux vidéo visible | |
| K3 | Mode avion, relancer l'appli | Tous les écrans s'ouvrent (fichiers embarqués) | |
| K4 | Outils → Pièces de test → Télécharger STL | Feuille de partage Android ; enregistrer dans Fichiers ; le STL s'ouvre dans le slicer | |
| K5 | Bibliothèque → Exporter le paquet de capture (≈ 20 Mo) | Feuille de partage, fichier complet (taille cohérente), réimportable | |
| K6 | Importer une vidéo / des photos / un STL depuis la galerie ou Fichiers | Le sélecteur Android s'ouvre, le fichier est traité | |
| K7 | Capture 90 s puis traitement « Standard » | Pas de fermeture de l'appli (mémoire WebView) ; noter temps et pic mémoire | |
| K8 | Bouton Retour d'Android | Revient à l'écran précédent, quitte à l'accueil | |
| K9 | Voix française (Réglages → voix) | Voix audible ; sinon noter « absente » (la synthèse vocale dépend de la WebView) | |
| K10 | Verrouillage mise au point / exposition | Noter ce que la page Étalonnage rapporte (verrouillé / indisponible) | |

## Comment rapporter
Notez pour chaque ligne ✓ / ✗ et la valeur. Pour tout échec : capture d'écran + texte du message d'erreur + (si possible) le paquet de capture exporté (Bibliothèque → Exporter le paquet), qui permet de rejouer le traitement ici.
