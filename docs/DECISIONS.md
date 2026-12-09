# Décisions techniques

Chaque entrée : contexte → décision → conséquence. Les points marqués **À vérifier sur le téléphone** ne peuvent pas être validés dans l'environnement de développement (pas de téléphone, pas d'accès aux modèles distants).

## 1. Architecture

**Cœur pur TypeScript (`core/`) sans DOM.** Tout le calcul (détection de repères, étalonnage, poses, segmentation, enveloppe visuelle, maillage, E/S de formats, PDF) est testable avec Node/Vitest. L'application (`app/`) ne contient que l'interface, le stockage, la caméra et les Workers. `core/tsconfig.json` n'embarque que `lib: ES2022` : toute utilisation accidentelle du DOM casse `npm run typecheck`.

**Pas de framework UI.** Une petite fonction `h()` suffit (≈ 25 écrans simples) ; le bundle reste léger et le temps de chargement hors ligne minimal.

**Un seul paquet npm** (pas de workspaces) : `@core/*` est un alias Vite/TS. Moins de configuration, CI plus simple.

**Workers.** Le traitement lourd (analyse des images, segmentation, enveloppe, marching tetrahedra) tourne dans `core.worker.ts` ; la détection temps réel de la capture dans une seconde instance (`liveWorker`) pour ne pas être bloquée. L'annulation = `terminate()` du Worker (immédiate, sans point d'arrêt à maintenir).
Le décodage des images se fait dans le Worker (`createImageBitmap` + `OffscreenCanvas`) : **navigateur sans OffscreenCanvas → message d'erreur explicite** (Chrome/Edge/Firefox ≥ 105/Safari ≥ 16.4 conviennent).

**WASM : seulement `manifold-3d`.** Les opérations booléennes/décimation robustes (trous, coupe, jeu, décimation) viennent de manifold-3d (Apache-2.0, ~540 Ko). Le reste est en TypeScript : les gains d'un WASM maison ne justifiaient ni le coût de chaîne d'outils ni le risque.

## 2. Repères et étalonnage

**Dictionnaire ArUco maison, déterministe, non compatible OpenCV.** Les dictionnaires « v1 » (4×4 distance de Hamming ≥ 5 : ≥ 30 codes ; 5×5 ≥ 8 : ≥ 80 codes) sont générés par un tirage à graine fixe puis figés par un test d'instantané. Raison : pas de table à recopier ni de dépendance, détecteur entièrement écrit pour ce projet (seuillage adaptatif, étiquetage, suivi de contour, Douglas–Peucker, affinage par ajustement de droites). Conséquence : **les planches imprimées par d'autres outils ne sont pas reconnues** (seules celles de l'application le sont).

**Planche podium : anneau de 16 repères 4×4 de 14 mm à R = 60 mm sur un disque Ø150 mm, zone libre Ø≈ 90 mm.** Choix guidé par la simulation de détectabilité (`tools/detectability.ts`, résultats dans `docs/PRECISION.md`) : en simulation (caméra 960×720, bruit et flou), 14 mm est détecté à 100 % jusqu'à 260 mm dès 55° d'élévation, 96 % à 330 mm, mais seulement 44–48 % à 20° et 71–90 % à 35° (les repères vus très en biais sont peu fiables : d'où le tour bas guidé par la jauge de couverture, pas par les repères seuls) ; 16 repères garantissent ≥ 3 repères visibles quelle que soit la rotation du plateau. Planche A4 : 30 repères 5×5 de 20 mm sur le pourtour. Mire d'étalonnage : ChArUco 7×10, cases de 25 mm.

**Étalonnage obligatoire avant le scan.** Sur un podium, la caméra voit une scène plane qui tourne autour de sa normale : cette configuration est dégénérée pour estimer la focale (rotation autour de l'axe optique du plan). L'auto-étalonnage n'est donc **pas** fourni en capture podium. Il n'est pas non plus proposé en main levée (non implémenté, non validé) ; une focale « estimée » (0,8 × largeur) n'est offerte qu'en dernier recours avec avertissement « cotes non fiables ».

**Étalonnage enregistré par résolution *et* par mode (photo/vidéo).** Les modes photo et vidéo d'un téléphone n'ont ni le même recadrage ni la même stabilisation : la clé est `LONGxCOURT-mode`. Si l'étalonnage exact manque, l'application retombe sur un étalonnage de même format d'image mis à l'échelle, **avec avertissement**, et signale explicitement un changement de mode.

**Modèle de distorsion : Brown–Conrady, k1,k2 estimés** (pixels carrés, point principal libre). p1,p2,k3 ajustables mais inactifs par défaut : sur 15–25 vues ils sont mal contraints et dégradent la focale.

**Poses : PnP planaire** (homographie DLT + Levenberg–Marquardt avec perte de Huber, rejet de repères aberrants). Rejet d'images dont la pose saute par rapport à leurs voisines (séquences vidéo). L'ajustement de faisceaux global **n'est pas implémenté** : l'erreur de reprojection mesurée en synthétique (< 0,3 px) ne le justifiait pas ; à reconsidérer si le terrain montre de la dérive. L'option est documentée comme non faite.

## 3. Segmentation

**Pas de modèle d'IA (SAM, U²-Net…).** Les poids ne sont pas téléchargeables depuis l'environnement de développement (réseau restreint) et un modèle non vérifiable ne doit pas entrer dans une chaîne dont on publie la précision. Segmentation classique, entièrement locale : a priori géométrique (enveloppe convexe de la zone libre × hauteur max projetée), mélanges gaussiens couleur d'avant-/arrière-plan, itérations de type GrabCut, repères projetés forcés en fond, contrainte par l'enveloppe visuelle de l'itération précédente (boucle *tailler → reprojeter → corriger*), retouche manuelle au pinceau (vert = pièce, rouge = fond), tap-sélection. L'interface `segmentView(view, board, params, ctx)` reste remplaçable par un modèle.

**Zone libre colorée (option).** Un fond blanc + pièce claire + ombres dures est le cas le plus difficile (ombre ≈ pièce). Une teinte imprimée (vert) dans la zone libre rend la pièce séparable ; la segmentation modélise la teinte et ses variantes de luminosité. Recommandé pour pièces blanches/claires ; documenté dans les conseils.

## 4. Reconstruction

**Enveloppe visuelle (visual hull) comme base, grille adaptée à l'objet** (≥ 256 voxels sur la plus grande dimension en « Fin », 192 « Standard », 128 « Rapide »), distance signée aux silhouettes (précision sous-pixel), tolérance « k vues peuvent se tromper », rognage par le plan de la planche.

**Marching tetrahedra (6 tétraèdres par cube) plutôt que marching cubes.** Découpe cohérente → surface **toujours fermée et manifold**, ce qui est le critère d'impression. Coût : ~2× plus de triangles, repris par la décimation manifold (écart ≤ 0,04 mm).

**Limite connue de l'enveloppe visuelle :** les faces supérieures plates sont surestimées d'environ `demi-largeur × tan(élévation minimale)` et les concavités ne sont pas visibles. Mesuré : voir PRECISION.md (hauteur du cube). Atténuation : vues à 60–80° d'élévation (jauge dôme) ; le raffinement photométrique peut retirer de la matière.

**Raffinement photométrique (balayage de plans NCC + fusion TSDF) : expérimental, désactivé par défaut.** Il ne fait que *retirer* de la matière dans l'enveloppe (jamais en ajouter), exige ≥ 2 vues voisines et des surfaces texturées. Mesuré sur une pièce texturée synthétique : distance moyenne 0,44 → 0,29 mm, mais pics de 12 mm sur zones uniformes : d'où la désactivation par défaut et l'étiquette « expérimental ».

**Nettoyage :** plus grande composante, bouchage de trous (≤ 500 arêtes), lissage de Taubin (6 itérations, sans rétrécissement), décimation manifold, contrôle d'étanchéité (arêtes libres, non-manifold, orientation), pose sur le plan Z = 0, orientation d'impression automatique (surplombs à 45°).

## 5. Édition et formats

**Décalage de jeu (± mm) par déplacement des sommets le long des normales**, avec contrôle de validité du résultat (la Minkowski/offset exact de manifold-3d a été écarté : lent et fragile en WASM mobile). Valable pour |d| ≲ 1 mm ; message d'erreur sinon.

**STL binaire obligatoire ; 3MF (zip sans compression, écrit à la main), OBJ, PLY en plus.** Lecture : STL (binaire/ASCII), OBJ, PLY (ASCII/binaire), GLB/glTF (transformations de nœuds). Noms de fichiers assainis (`safeFileName`). **Web Share** avec fichiers si le navigateur l'autorise, sinon téléchargement.

## 6. Application

**PWA hors ligne :** service worker généré au build (liste exacte des fichiers + empreinte), jamais de requête réseau applicative. Stockage : OPFS pour les images (repli IndexedDB si `createWritable` absent, ex. Safari), IndexedDB pour les métadonnées, `navigator.storage.persist()` demandé.

**Verrouillage caméra :** `focusMode/exposureMode/whiteBalanceMode = manual` avec les valeurs courantes si les capacités sont exposées, sinon repli silencieux **annoncé à l'écran** (liste « Non disponible »). **À vérifier sur le Xiaomi 14T / Chrome Android** (l'API est inégalement exposée).

**Capture photo haute résolution :** `ImageCapture.takePhoto()` si disponible (mode « photo », étalonnage séparé), sinon images du flux vidéo.

**Vitesse de rotation :** la vitesse angulaire est estimée à partir des poses (°/s) ; plage recommandée 15–20 °/s ; au-delà de ≈ 28 °/s la prise est suspendue (flou). **Valeurs à confirmer sur le terrain.**

**Guidage vocal :** `speechSynthesis` fr-FR (facultatif, détecté).

**Vidéo de secours :** `MediaRecorder` (WebM/MP4 selon le navigateur), stockée avec la session et exportable.

**Reprise :** chaque image est écrite sur disque dès sa prise ; la session est resauvegardée toutes les 5 images ; « Reprendre la capture » recharge la couverture déjà obtenue.

## 7. APK Android (Capacitor)

**Réalisé.** `android/` est un projet Capacitor 7 qui embarque `dist/` dans une WebView (`https://localhost`, contexte sécurisé : caméra, OPFS, workers et WASM fonctionnent comme dans Chrome). Le cœur et l'interface ne changent pas.

- **Caméra** : `getUserMedia` dans la WebView ; Capacitor demande la permission Android `CAMERA` au premier accès. Pas de plugin CameraX : le verrouillage de mise au point/exposition dépend de ce que la WebView expose (même détection de capacités et mêmes replis que sur le web). Un plugin CameraX reste l'évolution naturelle si le verrouillage est insuffisant sur le Xiaomi 14T.
- **Export de fichiers** : les liens `download` sur blob ne marchent pas dans une WebView. `app/src/lib/native.ts` écrit le fichier dans le cache de l'application (par morceaux de 768 Ko, le pont natif supporte mal les très grosses chaînes) puis ouvre la feuille de partage Android (`@capacitor/filesystem` + `@capacitor/share`). Testé en navigateur avec un pont Capacitor simulé ; **non testé sur appareil**.
- **Service worker** désactivé dans l'APK (fichiers déjà embarqués ; évite les caches périmés après une mise à jour d'APK).
- **Signature** : `android/app/scanner.keystore` (mot de passe `scanner3d`) est **versionné volontairement** : toutes les compilations (locale, CI) ont la même signature, donc les mises à jour s'installent par-dessus. C'est une clé de loisir **publique** : ne pas l'utiliser pour le Play Store (créer alors une clé privée et la fournir à la CI par secret).
- **Version** : `versionCode` = numéro d'exécution de la CI (`APP_VERSION_CODE`), 1 en local.
- **Construction dans l'environnement de développement** : SDK Android installé via `sdkmanager` (plateforme 35, build-tools 35.0.0) ; Maven Central renvoyait des 429, la compilation locale a utilisé le miroir de Google pour Maven Central via un script d'initialisation Gradle hors dépôt. La CI GitHub utilise les dépôts normaux.
- **Pas d'émulateur** (pas de KVM) : l'APK a été compilé, signé et inspecté (`apksigner`, `aapt2`) mais **jamais exécuté** ici. La validation réelle est dans `docs/TESTS_TERRAIN.md` (section K).

## 8. Déploiement

GitHub Pages par GitHub Actions (`ci.yml`) : build avec `base: './'` (fonctionne sous `/<dépôt>/`). Le déploiement n'a lieu que sur `main` après lint, types, tests, build et e2e. **Action requise côté dépôt :** *Settings → Pages → Source : GitHub Actions*, puis fusionner la branche de développement dans `main`.

## Annexe — enseignements de la segmentation sur images de caméra

Les images d'une vraie caméra (ici : caméra simulée de Chromium, MJPEG → YUV → canvas → JPEG) se comportent moins bien que des rendus directs. Mesuré en rejouant un paquet de capture hors navigateur : (1) les échantillons de fond « lointains » (ciel, horizon) ressemblaient au gris des flancs ombrés d'une pièce et les faisaient classer comme fond ; ils ne servent plus que si l'anneau proche manque d'échantillons ; (2) le seuil de nouveauté initial (99,5ᵉ percentile + 2,5) ne retenait que le dessus clair de la pièce : il est maintenant au 97ᵉ percentile + 0,5, les graines étant ensuite affinées par les tours de type GrabCut ; (3) la copie assombrie de la teinte de zone (ombre) est limitée à un seul facteur (0,6) pour ne pas absorber le gris sombre. Résultat sur ce paquet : hauteur 13,5 mm → 35,5 mm (limite théorique de l'enveloppe visuelle pour une vue minimale à 21°), empreinte 31,3 × 30,8 mm.
