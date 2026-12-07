# PLAN — Scanner 3D pour impression 3D

Objectif : filmer ou photographier une pièce posée sur une planche de repères imprimée, obtenir un STL en millimètres réels, 100 % local (PWA, hors ligne, sans serveur ni télémétrie).

## 1. Architecture

```
core/            moteur de calcul pur TypeScript (aucune dépendance DOM) — testable avec Node
  src/math       algèbre linéaire, Levenberg–Marquardt, Rodrigues
  src/camera     modèle sténopé + distorsion, homographie, PnP planaire, calibration (Zhang + LM)
  src/aruco      dictionnaire, détection de repères (contours, quad, décodage, affinage sous-pixel),
                 planches (anneau podium, A4, ChArUco), interpolation ChArUco
  src/pdf        écrivain PDF vectoriel minimal (échelle exacte) + planches imprimables
  src/image      niveaux de gris, netteté (variance du laplacien), flou de bougé, redimensionnement
  src/seg        segmentation : a priori géométrique + GMM couleur + graines (tap/pinceau) + raffinement par enveloppe
  src/recon      enveloppe visuelle (champ de distance signé min sur les vues), marching tetrahedra,
                 raffinement photométrique (balayage de plans NCC → carving/TSDF)
  src/mesh       soudure, composantes, bouchage de trous, Taubin, décimation, orientation, santé, BVH, distances
  src/io         STL (binaire/ASCII), 3MF (zip), OBJ, PLY, glTF/GLB (lecture) ; ZIP
  src/synth      rendu synthétique (rastériseur + plan texturé + ombres + bruit/flou), formes de référence
  src/pipeline   poses, sélection d'images, orchestrateur de bout en bout, métriques
app/             PWA (Vite) : interface mobile d'abord, 100 % français, Workers
tests/           tests unitaires/intégration (Vitest) + e2e (Playwright, caméra simulée Chrome)
tools/           jeu de données, benchmarks de précision, licences
docs/            DECISIONS.md, PRECISION.md, TESTS_TERRAIN.md
```

## 2. Chemin critique (jalon 1 = « premier STL »)

calibration ChArUco → planche de repères (PDF) → détection ArUco → poses (PnP) → segmentation → enveloppe visuelle → marching tetrahedra → nettoyage → STL à l'échelle.
Ce chemin doit tourner de bout en bout (Node, données synthétiques) **avant** tout raffinement.

## 3. Jalons

| # | Jalon | Critère d'acceptation |
|---|-------|-----------------------|
| M0 | Squelette, PLAN, CI de base | `npm run typecheck && npm test` verts |
| M1 | Maths, caméra, ArUco, PDF, planches | Détection ≥ 99 % sur rendus synthétiques ; PDF à 100 % (carré témoin 50 mm exact) |
| M2 | Rendu synthétique, poses, calibration | Calibration retrouve f à < 1 % et RMS reprojection < 0,5 px sur synthétique ; pose : erreur de position < 0,5 mm |
| M3 | Segmentation, enveloppe, maillage, STL | Cube 30 mm scanné : erreur de cote < 1 mm, maillage étanche |
| M4 | Photométrie, nettoyage, orientation, E/S formats, édition | Allers-retours STL/OBJ/PLY/3MF/GLB OK ; booléens manifold OK |
| M5 | Application (capture, calibration, import, traitement, visionneuse, édition, export, convertisseur, bibliothèque, pièces de test, auto-test) | Toute fonction affichée fonctionne (test e2e) |
| M6 | E2E Playwright, CI/CD, PWA hors ligne, docs | CI verte ; docs/PRECISION.md rempli de valeurs mesurées |
| M7 | Bonus Capacitor/CameraX | Seulement si M0–M6 sont validés ET compilable ici |

## 4. Risques et parades

| Risque | Parade |
|--------|--------|
| Pas de modèle IA téléchargeable ici (réseau restreint) et impossible à valider sans téléphone | Segmentation classique (a priori géométrique + GMM + graines utilisateur + raffinement par enveloppe), interface `Segmenter` extensible ; décision écrite dans DECISIONS.md |
| Focale non observable sur le podium (rotation autour de la normale du plan = vue dégénérée) | Calibration préalable obligatoire (ChArUco) ; avertissement si la résolution/mode diffère ; auto-calibration seulement en main levée |
| Surfaces sans texture : stéréo photométrique peu fiable | Raffinement seulement en *carving* (il ne peut qu'enlever de la matière à l'intérieur de l'enveloppe), vote multi-vues, mesuré sur synthétique et désactivable |
| Mémoire/temps sur téléphone | Grille bornée à la boîte de l'objet, évaluation avec sortie anticipée, Float32 unique, Workers, annulation, libération |
| Non-manifold du marching cubes | Marching tetrahedra (découpage cohérent → surface fermée) + vérification d'étanchéité |
| API navigateur variables (focus lock, OPFS, ImageCapture, WebCodecs) | Détection de fonctionnalités + replis, documentés dans DECISIONS.md |
| Impression PDF non à 100 % | Carré témoin 50 mm + règle ; avertissement dans l'appli |

## 5. Mesures obligatoires

Erreur de cote (mm), distance moyenne/max au modèle de référence, étanchéité, temps, mémoire — publiées dans `docs/PRECISION.md` (valeurs réelles, même moins bonnes que les cibles).
