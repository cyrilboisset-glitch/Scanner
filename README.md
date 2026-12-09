# Scanner 3D — de la pièce à l'STL, avec un téléphone

Posez une pièce sur une **planche de repères imprimée**, filmez-la (ou photographiez-la) en tournant autour — ou faites-la tourner sur un plateau —, et obtenez un **fichier STL à l'échelle réelle (mm)**, prêt pour votre slicer.

- **100 % local** : tout le calcul se fait dans le navigateur de votre téléphone (Web Workers + WebAssembly). Aucun serveur, aucune télémétrie, **fonctionne hors ligne** une fois installé.
- Application web installable (PWA), interface mobile en français, mode sombre.
- Étapes guidées : étalonnage de la caméra → planche imprimable (PDF) → capture guidée → reconstruction → visionneuse avec mesures → édition pour l'impression → export STL / 3MF / OBJ / PLY.
- Outils : convertisseur GLB/glTF/OBJ/PLY → STL, bibliothèque de scans, pièces de test imprimables et assistant de précision.

> Précision attendue et limites **mesurées** : [docs/PRECISION.md](docs/PRECISION.md). Choix techniques : [docs/DECISIONS.md](docs/DECISIONS.md). Validation sur téléphone : [docs/TESTS_TERRAIN.md](docs/TESTS_TERRAIN.md).

## 1. Installer l'application sur le téléphone

### Option A — APK Android (recommandé pour tester)

Fichier : [`releases/scan3d.apk`](releases/scan3d.apk) (version « 1.0 »). Une fois la branche fusionnée dans `main`, la CI reconstruit l'APK à chaque commit et le publie aussi à côté de l'application : `https://cyrilboisset-glitch.github.io/Scanner/scan3d.apk`.

1. Copiez l'APK sur le téléphone (ou téléchargez-le depuis GitHub).
2. Ouvrez-le ; si Android le demande, autorisez « Installer des applications inconnues » pour l'application qui l'a ouvert (Fichiers, Chrome…). Play Protect peut avertir : l'APK est signé avec une clé de loisir, pas publiée sur le Play Store.
3. Au premier lancement, autorisez la **caméra**. Les exports (STL, PDF, paquet de capture) ouvrent la **feuille de partage Android** : choisissez « Fichiers » / Drive / votre slicer.

L'APK embarque l'application web (aucun réseau nécessaire) dans une WebView Android via Capacitor : mêmes écrans, mêmes calculs. Mise à jour : installez simplement un APK plus récent par-dessus (même clé de signature).

### Option B — Application web installable (PWA)

1. Ouvrez l'adresse de l'application dans **Chrome (Android)** : `https://cyrilboisset-glitch.github.io/Scanner/` (voir « Publication » plus bas si la page n'existe pas encore).
2. Menu ⋮ → **Installer l'application** (ou « Ajouter à l'écran d'accueil »). Elle s'ouvre ensuite en plein écran, même sans réseau.
3. Au premier lancement, autorisez la **caméra**. Dans *Outils → Réglages*, vérifiez que le stockage est « persistant » (sinon le navigateur peut effacer vos captures).

iPhone/Safari : l'application fonctionne (Safari ≥ 16.4) mais le verrouillage de la mise au point et la photo haute résolution y sont limités.

## 2. Matériel

| Quoi | Pourquoi |
|---|---|
| Imprimante (couleur si possible) + papier blanc mat | planche de repères et mire d'étalonnage |
| Règle ou pied à coulisse | vérifier le carré témoin de 50 mm, mesurer la pièce de test |
| Plateau tournant (« podium ») **ou** simple tour de la pièce à la main | prise de vue tout autour |
| Trépied / support de téléphone | images nettes, trajectoire régulière |
| Lumière douce et diffuse (fenêtre voilée, 2 lampes avec papier calque) | pas d'ombres dures |
| Fond uni, mat, sans motif | segmentation fiable |
| Talc / spray matifiant (pièces brillantes, noires, transparentes) | la photogrammétrie n'aime pas les reflets |

## 3. Pas à pas

### Étape 1 — Étalonner la caméra (une fois par résolution et par mode)
1. *Accueil → Étalonnage* : imprimez la mire **ChArUco** (page *Planches de repères*), collez-la sur un support plan et rigide.
2. Choisissez la **résolution et la source (vidéo / photo)** que vous utiliserez pour scanner, puis *Démarrer la caméra*.
3. Bougez/inclinez la mire : coins de l'image, près et loin, ±30°. Les vues sont prises automatiquement (15 à 25).
4. *Calculer l'étalonnage* → lisez le rapport (erreur de reprojection : **< 0,5 px excellent, < 1 px correct**) → *Enregistrer*.

L'étalonnage est enregistré **par résolution et par mode**. Si vous scannez dans un autre mode/une autre résolution, l'application vous prévient.

### Étape 2 — Imprimer la planche
1. *Planches de repères* → **Podium** (disque Ø150 mm) ou **A4**. Option *zone colorée* pour les pièces blanches/claires.
2. Imprimez **à 100 % (taille réelle)**, jamais « ajuster à la page ». Papier blanc mat.
3. Mesurez le **carré témoin de 50 mm** (page 2) : s'il mesure par exemple 49,5 mm, saisissez-le dans *Réglages → Échelle d'impression* : toutes les cotes seront corrigées.
4. Découpez le disque et collez-le au centre de votre plateau (ou posez la feuille A4 à plat).

### Étape 3 — Capturer
**Avec un podium (recommandé)** :
1. Téléphone sur trépied, planche entière dans l'image, pièce centrée sur la croix, **sans toucher les repères**.
2. *Capture* → mode *Podium* → *Démarrer la caméra* → *Verrouiller mise au point / exposition* (si disponible) → *Démarrer la capture*.
3. Faites tourner le plateau **régulièrement, ≈ 15–20 °/s (un tour en ≈ 20 s)**. L'application affiche la vitesse, la netteté, l'erreur de reprojection et la **jauge dôme** ; elle prend les images toute seule.
4. Faites **3 tours** en changeant la hauteur du téléphone : ≈ 15–20° (le plus important pour la hauteur de la pièce), ≈ 40°, ≈ 65°.
5. *Terminer et traiter* quand la jauge indique une couverture suffisante (30 à 60 images nettes).

**Main levée** : mode *Main levée*, tournez autour de la planche, 3 repères minimum visibles en permanence, variez la hauteur.
**Vidéo ou photos déjà prises** : *Accueil → Importer vidéo / photos* (toutes les photos de même taille). Une **vidéo de secours** peut être enregistrée pendant la capture.

### Étape 4 — Traiter
Choisissez la qualité (*Rapide* = aperçu, *Standard*, *Fin*), indiquez si la zone est colorée, lancez. Le rapport montre les images retenues et rejetées. Contrôlez le **détourage** : peignez en vert ce qui est la pièce, en rouge le fond, puis *Recalculer*.

### Étape 5 — Vérifier, éditer, exporter
Visionneuse : cotes de la boîte englobante, **mesure à 2 points**, **plan de coupe**, **correction d'échelle** par une longueur connue, **rapport de santé** (étanchéité, volume, composantes). Édition : orientation d'impression automatique, trous cylindriques, coupe plane, jeu ±mm, miroir, annuler/rétablir. Export **STL binaire** (+ 3MF, OBJ, PLY) via la feuille de partage ou en téléchargement.

### Étape 6 — Mesurer la précision réelle
*Outils → Pièces de test* : imprimez le cube de 30 mm ou le cylindre étagé, mesurez-les au pied à coulisse, scannez-les, puis *Test de précision* compare le scan à vos mesures.

## 4. Dépannage

| Symptôme | Cause probable | Remède |
|---|---|---|
| « Planche non vue » | trop près/loin, lumière, repères cachés | reculer, planche entière dans l'image, ≥ 3 repères visibles |
| Cotes toutes décalées dans le même sens | impression pas à 100 % ou étalonnage d'une autre résolution | carré témoin → Réglages ; refaire l'étalonnage au bon mode |
| « Étalonnage approximatif » | résolution/mode différents de l'étalonnage | refaire l'étalonnage |
| Pièce trop haute dans le modèle | peu de vues basses | tour à 15–20° ; la hauteur du dessus est surestimée sinon |
| Pièce blanche mal détourée | ombre/papier de même teinte | planche à zone colorée ; lumière diffuse ; retoucher au pinceau |
| Pièce brillante/noire/transparente : forme aberrante | reflets | voile de talc ou de spray matifiant |
| Trous et creux absents | invisibles par silhouette | normal : percez-les dans l'éditeur |
| « Trop vite : ralentissez » | rotation > ~25 °/s | ralentir, trépied |
| Maillage « non étanche » | trou de reconstruction | bouton *Réparer automatiquement* |
| Mémoire/lenteur sur le téléphone | qualité *Fin* | *Standard* ou *Rapide* ; fermer les autres applications |
| Caméra refusée | permission | réglages du site → caméra → autoriser |

## 5. Développement

```bash
npm ci
npm run dev          # serveur de développement
npm test             # tests unitaires et d'intégration (Vitest, cœur testé sous Node)
npm run lint && npm run typecheck
npm run build        # PWA dans dist/
npm run test:e2e     # Playwright + Chromium avec caméra simulée (build requis)
npm run apk          # APK signé → android/app/build/outputs/apk/release/app-release.apk (JDK 21 + SDK Android 35)
npm run precision    # mesures de précision synthétiques → docs/PRECISION.md
node --import tsx tools/detectability.ts   # simulation de détectabilité des repères
npm run licenses     # THIRD_PARTY_LICENSES.txt
```

Structure : `core/` (moteur pur TypeScript sans DOM), `app/` (interface PWA), `tests/` (unitaires + e2e), `tools/` (jeux de données synthétiques, précision), `docs/`. Détails : [PLAN.md](PLAN.md).

## 6. Publication sur GitHub Pages

Le workflow `.github/workflows/ci.yml` lance lint, types, tests, build et e2e, puis déploie sur GitHub Pages **depuis `main`**. À faire une fois dans le dépôt : *Settings → Pages → Build and deployment → Source : **GitHub Actions***, puis fusionner la branche de développement dans `main`.

## 7. Confidentialité et licences

Aucune donnée ne quitte l'appareil. Licence MIT ([LICENSE](LICENSE)) ; composants tiers : [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt).
