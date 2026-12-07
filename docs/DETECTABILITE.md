# Détectabilité des repères (simulation)

Généré par `tools/detectability.ts` — caméra simulée 960×720 (focale 0,8×largeur, distorsion k1=−0,03), bruit gaussien σ=2, flou σ=0,9 px, anneau de 16 repères à R = 60 mm, 3 rotations de plateau par cellule. Taux = repères entièrement visibles correctement identifiés / repères entièrement visibles. FP = identifiants faux ou hors vue (total).

## Repères 4×4

| Taille | Élév. \ Distance | 200 mm | 260 mm | 330 mm | 420 mm |
|---|---|---:|---:|---:|---:|
| 10 mm | 20° | 33 % | 29 % | 17 % | 0 % |
| 10 mm | 35° | 79 % | 60 % | 52 % | 29 % |
| 10 mm | 55° | 98 % | 85 % | 90 % | 90 % |
| 10 mm | 75° | 100 % | 94 % | 94 % | 85 % |
| 12 mm | 20° | 46 % | 29 % | 23 % | 13 % |
| 12 mm | 35° | 90 % | 69 % | 56 % | 54 % |
| 12 mm | 55° | 100 % | 98 % | 88 % | 88 % |
| 12 mm | 75° | 100 % | 98 % | 90 % | 83 % |
| 14 mm | 20° | 44 % | 48 % | 44 % | 21 % |
| 14 mm | 35° | 90 % | 85 % | 71 % | 54 % |
| 14 mm | 55° | 100 % | 100 % | 96 % | 83 % |
| 14 mm | 75° | 100 % | 100 % | 96 % | 88 % |
| 16 mm | 20° | 40 % | 42 % | 52 % | 31 % |
| 16 mm | 35° | 75 % | 65 % | 67 % | 50 % |
| 16 mm | 55° | 79 % | 83 % | 81 % | 83 % |
| 16 mm | 75° | 83 % | 85 % | 90 % | 88 % |
| 20 mm | 20° | 0 % | 0 % | 0 % | 0 % |
| 20 mm | 35° | 0 % | 0 % | 0 % | 0 % |
| 20 mm | 55° | 0 % | 0 % | 0 % | 0 % |
| 20 mm | 75° | 4 % | 0 % | 0 % | 0 % |

## Repères 5×5

| Taille | Élév. \ Distance | 200 mm | 260 mm | 330 mm | 420 mm |
|---|---|---:|---:|---:|---:|
| 10 mm | 20° | 33 % | 21 % | 10 % | 2 % |
| 10 mm | 35° | 81 % | 50 % | 44 % | 19 % |
| 10 mm | 55° | 96 % | 83 % | 88 % | 71 % |
| 10 mm | 75° | 100 % | 94 % | 90 % | 75 % |
| 12 mm | 20° | 44 % | 27 % | 19 % | 4 % |
| 12 mm | 35° | 92 % | 63 % | 63 % | 38 % |
| 12 mm | 55° | 100 % | 96 % | 92 % | 83 % |
| 12 mm | 75° | 100 % | 100 % | 96 % | 81 % |
| 14 mm | 20° | 44 % | 44 % | 35 % | 8 % |
| 14 mm | 35° | 90 % | 88 % | 73 % | 50 % |
| 14 mm | 55° | 100 % | 100 % | 96 % | 81 % |
| 14 mm | 75° | 100 % | 100 % | 98 % | 90 % |
| 16 mm | 20° | 40 % | 40 % | 48 % | 19 % |
| 16 mm | 35° | 73 % | 65 % | 69 % | 48 % |
| 16 mm | 55° | 77 % | 83 % | 85 % | 83 % |
| 16 mm | 75° | 83 % | 85 % | 90 % | 90 % |
| 20 mm | 20° | 0 % | 0 % | 0 % | 0 % |
| 20 mm | 35° | 0 % | 0 % | 0 % | 0 % |
| 20 mm | 55° | 0 % | 0 % | 0 % | 0 % |
| 20 mm | 75° | 0 % | 0 % | 0 % | 0 % |

## Synthèse (distances ≤ 330 mm, toutes élévations)

| Taille | 4×4 | 5×5 |
|---|---:|---:|
| 10 mm | 69 % | 66 % |
| 12 mm | 74 % | 74 % |
| 14 mm | 81 % | 81 % |
| 16 mm | 70 % | 70 % |
| 20 mm | 0 % | 0 % |

Erreur moyenne de position caméra (PnP, mm) à 260 mm, élévation 35°, repères de 14 mm 4×4 : 0,05.

**Choix retenu :** 16 repères 4×4 de 14 mm. Les repères 4×4 plus gros sont mieux détectés en limite de résolution (cellules plus grandes en pixels) ; 14 mm est le plus grand carré qui tient dans l'anneau de R = 60 mm sans empiéter sur la zone libre Ø90 mm ni se toucher (16 repères → pas d'arc de 23,6 mm). Les repères 5×5 de même taille perdent en détectabilité à distance (cellules plus petites) : réservés à la planche A4 (repères de 20 mm).
