# Précision mesurée

> Généré par `npm run precision` le 2026-12-07 — **données synthétiques** (rendu logiciel d'une planche, d'un objet de référence connu au micron près, bruit capteur, flou, ombres). Machine : Intel(R) Xeon(R) Processor @ 2.30GHz (4 cœurs), Node v22.23.5.
> Ce ne sont **pas** des mesures sur un vrai téléphone : voir *Limites de la simulation* et `docs/TESTS_TERRAIN.md` pour la validation sur appareil.

## Protocole

- Planche podium (anneau de 16 repères de 14 mm), caméra simulée 960×720 (focale 0,8×largeur, hypothèse), distance 260 mm, 4 tours à 25°, 45°, 65°, 80° d'élévation × 12 vues = 48 vues, jusqu'à 60 retenues.
- Poses estimées par PnP à partir des repères détectés (aucune pose « vérité » utilisée par le pipeline).
- Reconstruction « Standard » : largeur de travail 800 px, 200 voxels sur la plus grande dimension, tolérance 1 vue.
- Écart au modèle de référence : distances surface→surface dans les deux sens (8 000 points chacun), **sans aucun alignement** (mesure donc aussi l'erreur de pose et d'échelle). Erreur de cote = valeur du scan − cote nominale.
- Cibles initiales : distance moyenne < 0,5 mm sur un objet de 60 mm ; ici les objets font 30–40 mm. Les valeurs ci-dessous sont les valeurs mesurées, y compris quand elles sont moins bonnes.

## Résultats par scène

| Scène | Distance moy. (mm) | p95 (mm) | max (mm) | Volume | Étanche | Triangles | Temps (s) | Pic RAM (Mo) |
|---|---:|---:|---:|---:|:-:|---:|---:|---:|
| Cube 30 mm, zone colorée, lumière diffuse | 0,45 | 2,93 | 5,62 | +5,79 % | oui | 13 170 | 58,5 | 1483 |
| Cube 30 mm, zone colorée, ombre dure | 0,44 | 2,85 | 5,63 | +7,11 % | oui | 14 850 | 57,9 | 1483 |
| Cube 30 mm blanc sur zone blanche, lumière diffuse | 0,67 | 2,82 | 5,55 | +13,44 % | oui | 16 046 | 55,3 | 1417 |
| Cube 30 mm, objectif avec distorsion (k1 = −0,03) | 0,50 | 3,24 | 6,04 | +6,89 % | oui | 12 940 | 63,1 | 1463 |
| Cube 30 mm, capture main levée (trajectoire bruitée) | 0,48 | 3,15 | 5,80 | +6,25 % | oui | 13 146 | 62,4 | 1432 |
| Cylindre étagé Ø40/30/20 × 30, trous | 1,16 | 8,72 | 13,16 | +19,34 % | oui | 22 278 | 58,9 | 1423 |
| Sphère Ø40 | 0,24 | 0,36 | 1,01 | -3,03 % | oui | 15 782 | 54,3 | 1418 |
| Cube 30 mm texturé + raffinement photométrique (expérimental) | 0,43 | 3,02 | 5,95 | +0,79 % | oui | 278 558 | 72,1 | 1878 |

## Erreurs de cotes (scan − nominal, mm)

**Cube 30 mm, zone colorée, lumière diffuse** — cas de référence recommandé. 48/48 vues retenues, couverture du dôme 63 %, erreur de position caméra moyenne 0,05 mm (max 0,23).

| Cote | Nominal | Mesuré | Erreur |
|---|---:|---:|---:|
| Longueur | 30,00 | 30,54 | +0,54 |
| Largeur | 30,00 | 30,51 | +0,51 |
| Hauteur | 30,00 | 35,66 | +5,66 |

**Cube 30 mm, zone colorée, ombre dure** — lampe unique (ombre portée). 48/48 vues retenues, couverture du dôme 63 %, erreur de position caméra moyenne 0,05 mm (max 0,23).

| Cote | Nominal | Mesuré | Erreur |
|---|---:|---:|---:|
| Longueur | 30,00 | 30,75 | +0,75 |
| Largeur | 30,00 | 30,73 | +0,73 |
| Hauteur | 30,00 | 35,65 | +5,65 |

**Cube 30 mm blanc sur zone blanche, lumière diffuse** — pièce claire sans zone colorée. 48/48 vues retenues, couverture du dôme 65 %, erreur de position caméra moyenne 0,04 mm (max 0,17).

| Cote | Nominal | Mesuré | Erreur |
|---|---:|---:|---:|
| Longueur | 30,00 | 31,85 | +1,85 |
| Largeur | 30,00 | 31,85 | +1,85 |
| Hauteur | 30,00 | 35,65 | +5,65 |

**Cube 30 mm, objectif avec distorsion (k1 = −0,03)** — étalonnage supposé exact. 48/48 vues retenues, couverture du dôme 65 %, erreur de position caméra moyenne 0,11 mm (max 0,33).

| Cote | Nominal | Mesuré | Erreur |
|---|---:|---:|---:|
| Longueur | 30,00 | 30,55 | +0,55 |
| Largeur | 30,00 | 30,52 | +0,52 |
| Hauteur | 30,00 | 36,05 | +6,05 |

**Cube 30 mm, capture main levée (trajectoire bruitée)** — bruit de trajectoire ±3°, ±4 % de distance. 48/48 vues retenues, couverture du dôme 56 %, erreur de position caméra moyenne 0,05 mm (max 0,18).

| Cote | Nominal | Mesuré | Erreur |
|---|---:|---:|---:|
| Longueur | 30,00 | 30,80 | +0,80 |
| Largeur | 30,00 | 30,31 | +0,31 |
| Hauteur | 30,00 | 35,90 | +5,90 |

**Cylindre étagé Ø40/30/20 × 30, trous** — trous non visibles par silhouette (comblés). 48/48 vues retenues, couverture du dôme 63 %, erreur de position caméra moyenne 0,05 mm (max 0,23).

| Cote | Nominal | Mesuré | Erreur |
|---|---:|---:|---:|
| Ø à z=5 | 40,00 | 39,56 | -0,44 |
| Ø à z=11 | 30,00 | 37,78 | +7,78 |
| Ø à z=21 | 20,00 | 28,34 | +8,34 |
| Hauteur | 30,00 | 33,82 | +3,82 |

**Sphère Ø40** — forme convexe lisse. 48/48 vues retenues, couverture du dôme 63 %, erreur de position caméra moyenne 0,05 mm (max 0,23).

| Cote | Nominal | Mesuré | Erreur |
|---|---:|---:|---:|
| Diamètre XY (max) | 40,00 | 39,31 | -0,69 |
| Diamètre XY (min) | 40,00 | 39,29 | -0,71 |
| Hauteur | 40,00 | 41,03 | +1,03 |

**Cube 30 mm texturé + raffinement photométrique (expérimental)** — surface texturée (mouchetis). 48/48 vues retenues, couverture du dôme 63 %, erreur de position caméra moyenne 0,05 mm (max 0,23).

| Cote | Nominal | Mesuré | Erreur |
|---|---:|---:|---:|
| Longueur | 30,00 | 30,54 | +0,54 |
| Largeur | 30,00 | 30,52 | +0,52 |
| Hauteur | 30,00 | 35,99 | +5,99 |

## Temps détaillés

| Scène | Analyse des images | Reconstruction + nettoyage | Total | (rendu synthétique, hors mesure) |
|---|---:|---:|---:|---:|
| cube-teinte | 2,6 s | 55,9 s | 58,5 s | 36,4 s |
| cube-ombres | 3,3 s | 54,6 s | 57,9 s | 39,8 s |
| cube-blanc | 1,9 s | 53,4 s | 55,3 s | 30,0 s |
| cube-distorsion | 2,9 s | 60,2 s | 63,1 s | 39,0 s |
| cube-main | 2,6 s | 59,8 s | 62,4 s | 31,1 s |
| cylindre | 3,4 s | 55,5 s | 58,9 s | 32,5 s |
| sphere | 2,3 s | 52,1 s | 54,3 s | 31,9 s |
| cube-photo | 2,5 s | 69,5 s | 72,1 s | 27,9 s |

Temps sur PC ; **un téléphone sera plusieurs fois plus lent** (à mesurer : voir TESTS_TERRAIN.md). Le pic de mémoire inclut le jeu de données synthétique chargé en RAM.

## Bout en bout navigateur (Playwright, caméra simulée 640×480)

- **Étalonnage** à partir de la mire ChArUco filmée par la caméra simulée : focale mesurée 539,9 px pour 540,0 px réels (écart -0,02 %), erreur de reprojection 0,093 px.
- **Capture en direct → STL** (cube 30 mm, 95 images prises automatiquement, préréglage « Rapide » 128 voxels) : empreinte 30,50 × 30,34 mm, hauteur 31,98 mm, étanche, 14982 triangles, traitement 56 s (Chromium sans GPU sur PC).
- **Import de 36 photos** (cube 30 mm, 4 élévations, qualité « Standard ») : empreinte 31,64 × 31,64 mm, hauteur 32,49 mm, étanche, 15 232 triangles, traitement 34 s.

## Lecture et limites

- **Hauteur des faces planes du dessus** : l'enveloppe visuelle surestime le dessus d'environ `demi-largeur × tan(élévation minimale utilisée)` (au plus). Avec un tour bas à 25° et un cube de 30 mm : 15 × tan 25° ≈ 7 mm au maximum, +5,7 mm mesurés. Ce sont donc les vues **basses** (15–20°) qui réduisent l'écart (non mesuré ici : à vérifier avec un tour plus bas) ; l'application avertit quand aucune vue n'est sous 30°. Le raffinement photométrique ne le corrige que sur surfaces texturées.
- **Gradins et creux** : les marches d'un cylindre étagé (Ø40/30/20) sont partiellement comblées (+7,8 et +8,3 mm mesurés sur les diamètres des marches supérieures) car l'angle d'observation minimal ne permet pas de « voir » le coin intérieur ; la hauteur totale est surestimée de la même façon (+3,8 mm).
- **Concavités et trous** : invisibles par silhouette, donc comblés (cylindre : trous absents). Les cotes extérieures ne sont pas affectées.
- **Ombre dure sur papier blanc + pièce claire** : cas dégradé (scène « ombre dure » et « blanc »). Lumière diffuse et zone colorée recommandées.
- **Étalonnage supposé exact** dans les scènes synthétiques ; sur appareil, l'étalonnage réel a une incertitude propre (focale ± 0,3 %, soit ± 0,1 mm à 30 mm).
- **Échelle d'impression de la planche** : une impression à 99 % donne 1 % d'erreur de toutes les cotes ; corrigez-la via le carré témoin (Réglages).
- **Limites de la simulation** : pas de vraie texture de la pièce ni de flou optique réel, pas d'exposition variable, caméra sans rolling shutter ; le bruit est gaussien. Les résultats réels seront probablement moins bons ; la procédure TESTS_TERRAIN.md sert à les mesurer.
