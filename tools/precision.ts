/**
 * Mesure de précision de bout en bout sur données synthétiques (rendu + poses + segmentation + enveloppe + nettoyage).
 *   npm run precision            → toutes les scènes, écrit docs/PRECISION.md
 *   npm run precision -- --scene=cube-teinte   (une scène, JSON sur stdout ; utilisé par le parent)
 * Chaque scène tourne dans un processus séparé pour mesurer le pic de mémoire (RSS) réellement.
 */
import Module from 'manifold-3d';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { getDataset } from './dataset';
import { makeRingBoard } from '../core/src/aruco/board';
import { cameraCenter, type Intrinsics } from '../core/src/camera/model';
import { phoneCamera } from '../core/src/synth/cameras';
import { analyzeFrame, toGrayFromRGB } from '../core/src/pipeline/frames';
import { selectFrames, domeCoverage } from '../core/src/pipeline/select';
import { scanFromViews } from '../core/src/pipeline/scan';
import { compareMeshes } from '../core/src/mesh/metrics';
import { boxMesh, transformMesh, type TriMesh } from '../core/src/mesh/mesh';
import { footprintRect, sliceDiameter } from '../core/src/mesh/measure';
import { makeSteppedCylinder, TEST_STEPPED } from '../core/src/mesh/testparts';
import { initManifold, manifoldModule } from '../core/src/mesh/ops';
import { ZONE_TINT } from '../core/src/pdf/boardsPdf';

interface SceneDef { id: string; title: string; build: () => TriMesh; cotes: (m: TriMesh) => { label: string; nominal: number; value: number }[];
  tint: boolean; shadows: boolean; hand?: boolean; distort?: boolean; photometric?: boolean; elevations: number[]; perTurn: number; width: number; voxels: number; note: string }

const rot = (m: TriMesh, a: number) => transformMesh(m, (p) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a), p[2]]);
const cubeCotes = (m: TriMesh) => { const r = footprintRect(m); return [{ label: 'Longueur', nominal: 30, value: r.length }, { label: 'Largeur', nominal: 30, value: r.width }, { label: 'Hauteur', nominal: 30, value: r.height }]; };
const cylCotes = (m: TriMesh) => { const bb = footprintRect(m); return [...TEST_STEPPED.slices.map((s) => ({ label: `Ø à z=${s.z}`, nominal: s.d, value: sliceDiameter(m, s.z)?.diameter ?? NaN })), { label: 'Hauteur', nominal: 30, value: bb.height }]; };
const sphereCotes = (m: TriMesh) => { const r = footprintRect(m); return [{ label: 'Diamètre XY (max)', nominal: 40, value: r.length }, { label: 'Diamètre XY (min)', nominal: 40, value: r.width }, { label: 'Hauteur', nominal: 40, value: r.height }]; };

const SCENES: SceneDef[] = [
  { id: 'cube-teinte', title: 'Cube 30 mm, zone colorée, lumière diffuse', build: () => rot(boxMesh(30, 30, 30), 0.5), cotes: cubeCotes, tint: true, shadows: false, elevations: [25, 45, 65, 80], perTurn: 12, width: 960, voxels: 200, note: 'cas de référence recommandé' },
  { id: 'cube-ombres', title: 'Cube 30 mm, zone colorée, ombre dure', build: () => rot(boxMesh(30, 30, 30), 0.5), cotes: cubeCotes, tint: true, shadows: true, elevations: [25, 45, 65, 80], perTurn: 12, width: 960, voxels: 200, note: 'lampe unique (ombre portée)' },
  { id: 'cube-blanc', title: 'Cube 30 mm blanc sur zone blanche, lumière diffuse', build: () => rot(boxMesh(30, 30, 30), 0.5), cotes: cubeCotes, tint: false, shadows: false, elevations: [25, 45, 65, 80], perTurn: 12, width: 960, voxels: 200, note: 'pièce claire sans zone colorée' },
  { id: 'cube-distorsion', title: 'Cube 30 mm, objectif avec distorsion (k1 = −0,03)', build: () => rot(boxMesh(30, 30, 30), 0.5), cotes: cubeCotes, tint: true, shadows: false, distort: true, elevations: [25, 45, 65, 80], perTurn: 12, width: 960, voxels: 200, note: 'étalonnage supposé exact' },
  { id: 'cube-main', title: 'Cube 30 mm, capture main levée (trajectoire bruitée)', build: () => rot(boxMesh(30, 30, 30), 0.5), cotes: cubeCotes, tint: true, shadows: false, hand: true, elevations: [25, 45, 65, 80], perTurn: 12, width: 960, voxels: 200, note: 'bruit de trajectoire ±3°, ±4 % de distance' },
  { id: 'cylindre', title: 'Cylindre étagé Ø40/30/20 × 30, trous', build: () => makeSteppedCylinder(), cotes: cylCotes, tint: true, shadows: false, elevations: [25, 45, 65, 80], perTurn: 12, width: 960, voxels: 200, note: 'trous non visibles par silhouette (comblés)' },
  { id: 'sphere', title: 'Sphère Ø40', build: () => { const w = manifoldModule(); return fromMan(w.Manifold.sphere(20, 96).translate([0, 0, 20])); }, cotes: sphereCotes, tint: true, shadows: false, elevations: [25, 45, 65, 80], perTurn: 12, width: 960, voxels: 200, note: 'forme convexe lisse' },
  { id: 'cube-photo', title: 'Cube 30 mm texturé + raffinement photométrique (expérimental)', build: () => rot(boxMesh(30, 30, 30), 0.5), cotes: cubeCotes, tint: true, shadows: false, photometric: true, elevations: [25, 45, 65, 80], perTurn: 12, width: 960, voxels: 200, note: 'surface texturée (mouchetis)' },
];
import { fromManifold as fromMan } from '../core/src/mesh/ops';

async function runScene(def: SceneDef) {
  await initManifold(() => Module());
  const board = makeRingBoard();
  const K: Intrinsics = phoneCamera(def.width, Math.round(def.width * 0.75), 0.8, !!def.distort);
  const ref = def.build();
  const t0 = Date.now();
  const frames = getDataset(def.id, { board, mesh: ref, K, speckle: def.photometric ? 0.3 : 0.2, distort: !!def.distort, shadows: def.shadows, mode: def.hand ? 'hand' : 'podium', scene: { ...(def.tint ? { zoneTint: ZONE_TINT } : {}), speckleScale: 1.8 }, turns: def.elevations.map((elevation) => ({ elevation, frames: def.perTurn })), distance: 260, targetZ: 15 });
  const tRender = Date.now() - t0;
  const t1 = Date.now();
  const an = frames.map((f, i) => analyzeFrame(toGrayFromRGB(f.rgb, f.width, f.height), board, K, i));
  const infos = an.map((a) => a.info);
  const poseErr: number[] = [];
  infos.forEach((inf, i) => { if (inf.pose) { const c = cameraCenter(inf.pose), g = cameraCenter(frames[i].pose); poseErr.push(Math.hypot(c[0] - g[0], c[1] - g[1], c[2] - g[2])); } });
  const sel = selectFrames(infos, { max: 60 });
  const tAnalyze = Date.now() - t1;
  const t2 = Date.now();
  const res = scanFromViews(sel.map((i) => ({ id: i, rgb: frames[i].rgb, width: frames[i].width, height: frames[i].height, pose: infos[i].pose!, markers: an[i].markers.map((m) => m.corners) })), K, board,
    { voxels: def.voxels, workingWidth: 800, tint: def.tint ? (ZONE_TINT.map((v) => Math.round(v * 255)) as [number, number, number]) : undefined, photometric: def.photometric });
  const tRecon = Date.now() - t2;
  const c = compareMeshes(res.mesh, ref, 8000);
  const cotes = def.cotes(res.mesh);
  return {
    id: def.id, title: def.title, note: def.note,
    frames: frames.length, usable: infos.filter((i) => i.usable).length, selected: sel.length, coverage: domeCoverage(infos).overall,
    poseErrMeanMm: poseErr.reduce((a, b) => a + b, 0) / (poseErr.length || 1), poseErrMaxMm: Math.max(0, ...poseErr),
    cotes: cotes.map((k) => ({ ...k, err: k.value - k.nominal })),
    meanMm: c.meanSym, p95Mm: Math.max(c.toRef.p95, c.fromRef.p95), maxMm: c.hausdorff, volumeErrPct: ((c.volumeTest - c.volumeRef) / c.volumeRef) * 100,
    watertight: res.health.watertight, triangles: res.health.triangles, voxelMm: res.raw.stats.voxelMm,
    seconds: { analyse: tAnalyze / 1000, reconstruction: tRecon / 1000, total: (tAnalyze + tRecon) / 1000, rendu: tRender / 1000 },
    peakRssMB: process.resourceUsage().maxRSS / 1024,
  };
}

type Result = Awaited<ReturnType<typeof runScene>>;
const f = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d).replace('.', ',') : 'n/d');
const sg = (v: number) => (v >= 0 ? '+' : '') + f(v);

function report(rs: Result[]): string {
  const e2e = existsSync('out/e2e/results.json') ? JSON.parse(readFileSync('out/e2e/results.json', 'utf8')) : null;
  let md = `# Précision mesurée\n\n> Généré par \`npm run precision\` le ${new Date().toISOString().slice(0, 10)} — **données synthétiques** (rendu logiciel d'une planche, d'un objet de référence connu au micron près, bruit capteur, flou, ombres). Machine : ${os.cpus()[0]?.model.trim()} (${os.cpus().length} cœurs), Node ${process.version}.\n> Ce ne sont **pas** des mesures sur un vrai téléphone : voir *Limites de la simulation* et \`docs/TESTS_TERRAIN.md\` pour la validation sur appareil.\n\n`;
  md += `## Protocole\n\n- Planche podium (anneau de 16 repères de 14 mm), caméra simulée 960×720 (focale 0,8×largeur, hypothèse), distance 260 mm, 4 tours à 25°, 45°, 65°, 80° d'élévation × 12 vues = 48 vues, jusqu'à 60 retenues.\n- Poses estimées par PnP à partir des repères détectés (aucune pose « vérité » utilisée par le pipeline).\n- Reconstruction « Standard » : largeur de travail 800 px, 200 voxels sur la plus grande dimension, tolérance 1 vue.\n- Écart au modèle de référence : distances surface→surface dans les deux sens (8 000 points chacun), **sans aucun alignement** (mesure donc aussi l'erreur de pose et d'échelle). Erreur de cote = valeur du scan − cote nominale.\n- Cibles initiales : distance moyenne < 0,5 mm sur un objet de 60 mm ; ici les objets font 30–40 mm. Les valeurs ci-dessous sont les valeurs mesurées, y compris quand elles sont moins bonnes.\n\n`;
  md += `## Résultats par scène\n\n| Scène | Distance moy. (mm) | p95 (mm) | max (mm) | Volume | Étanche | Triangles | Temps (s) | Pic RAM (Mo) |\n|---|---:|---:|---:|---:|:-:|---:|---:|---:|\n`;
  for (const r of rs) md += `| ${r.title} | ${f(r.meanMm)} | ${f(r.p95Mm)} | ${f(r.maxMm)} | ${sg(r.volumeErrPct)} % | ${r.watertight ? 'oui' : '**non**'} | ${r.triangles.toLocaleString('fr-FR')} | ${f(r.seconds.total, 1)} | ${Math.round(r.peakRssMB)} |\n`;
  md += `\n## Erreurs de cotes (scan − nominal, mm)\n\n`;
  for (const r of rs) md += `**${r.title}** — ${r.note}. ${r.selected}/${r.frames} vues retenues, couverture du dôme ${Math.round(r.coverage * 100)} %, erreur de position caméra moyenne ${f(r.poseErrMeanMm)} mm (max ${f(r.poseErrMaxMm)}).\n\n| Cote | Nominal | Mesuré | Erreur |\n|---|---:|---:|---:|\n${r.cotes.map((k) => `| ${k.label} | ${f(k.nominal)} | ${f(k.value)} | ${sg(k.err)} |`).join('\n')}\n\n`;
  md += `## Temps détaillés\n\n| Scène | Analyse des images | Reconstruction + nettoyage | Total | (rendu synthétique, hors mesure) |\n|---|---:|---:|---:|---:|\n${rs.map((r) => `| ${r.id} | ${f(r.seconds.analyse, 1)} s | ${f(r.seconds.reconstruction, 1)} s | ${f(r.seconds.total, 1)} s | ${f(r.seconds.rendu, 1)} s |`).join('\n')}\n\nTemps sur PC ; **un téléphone sera plusieurs fois plus lent** (à mesurer : voir TESTS_TERRAIN.md). Le pic de mémoire inclut le jeu de données synthétique chargé en RAM.\n\n`;
  if (e2e) {
    md += `## Bout en bout navigateur (Playwright, caméra simulée 640×480)\n\n`;
    if (e2e.calibration) md += `- **Étalonnage** à partir de la mire ChArUco filmée par la caméra simulée : focale mesurée ${f(e2e.calibration.focalMeasured, 1)} px pour ${f(e2e.calibration.focalTrue, 1)} px réels (écart ${f(e2e.calibration.errPct)} %), erreur de reprojection ${f(e2e.calibration.rmsPx, 3)} px.\n`;
    if (e2e.captureScan) md += `- **Capture en direct → STL** (cube 30 mm, ${e2e.captureFrames} images prises automatiquement, préréglage « Rapide » 128 voxels) : empreinte ${f(e2e.captureScan.footprint[0])} × ${f(e2e.captureScan.footprint[1])} mm, hauteur ${f(e2e.captureScan.height)} mm, ${e2e.captureScan.watertight ? 'étanche' : 'NON étanche'}, ${e2e.captureScan.triangles} triangles, traitement ${f(e2e.processSeconds, 0)} s (Chromium sans GPU sur PC).\n`;
    if (e2e.photos) md += `- **Import de 36 photos** (cube 30 mm, 4 élévations, qualité « Standard ») : empreinte ${String(e2e.photos.footprint[0]).replace('.', ',')} × ${String(e2e.photos.footprint[1]).replace('.', ',')} mm, hauteur ${String(e2e.photos.height).replace('.', ',')} mm, ${e2e.photos.watertight ? 'étanche' : 'non étanche'}, ${e2e.photos.triangles} triangles, traitement ${Math.round(e2e.photos.seconds)} s.\n`;
    md += `\n`;
  }
  md += `## Lecture et limites\n\n- **Hauteur des faces planes du dessus** : l'enveloppe visuelle surestime le dessus d'environ \`demi-largeur × tan(élévation minimale utilisée)\` (au plus). Avec un tour bas à 25° et un cube de 30 mm : 15 × tan 25° ≈ 7 mm au maximum, +5,7 mm mesurés. Ce sont donc les vues **basses** (15–20°) qui réduisent l'écart (non mesuré ici : à vérifier avec un tour plus bas) ; l'application avertit quand aucune vue n'est sous 30°. Le raffinement photométrique ne le corrige que sur surfaces texturées.\n- **Gradins et creux** : les marches d'un cylindre étagé (Ø40/30/20) sont partiellement comblées (+7,8 et +8,3 mm mesurés sur les diamètres des marches supérieures) car l'angle d'observation minimal ne permet pas de « voir » le coin intérieur ; la hauteur totale est surestimée de la même façon (+3,8 mm).\n- **Concavités et trous** : invisibles par silhouette, donc comblés (cylindre : trous absents). Les cotes extérieures ne sont pas affectées.\n- **Ombre dure sur papier blanc + pièce claire** : cas dégradé (scène « ombre dure » et « blanc »). Lumière diffuse et zone colorée recommandées.\n- **Étalonnage supposé exact** dans les scènes synthétiques ; sur appareil, l'étalonnage réel a une incertitude propre (focale ± 0,3 %, soit ± 0,1 mm à 30 mm).\n- **Échelle d'impression de la planche** : une impression à 99 % donne 1 % d'erreur de toutes les cotes ; corrigez-la via le carré témoin (Réglages).\n- **Limites de la simulation** : pas de vraie texture de la pièce ni de flou optique réel, pas d'exposition variable, caméra sans rolling shutter ; le bruit est gaussien. Les résultats réels seront probablement moins bons ; la procédure TESTS_TERRAIN.md sert à les mesurer.\n`;
  return md;
}

async function main() {
  const arg = process.argv.find((a) => a.startsWith('--scene='));
  if (arg) {
    const def = SCENES.find((s) => s.id === arg.slice(8));
    if (!def) throw new Error('scène inconnue');
    console.log('RESULT ' + JSON.stringify(await runScene(def)));
    return;
  }
  const rs: Result[] = [];
  for (const s of SCENES) {
    process.stderr.write(`→ ${s.id}…\n`);
    const out = execFileSync(process.execPath, ['--import', 'tsx', 'tools/precision.ts', `--scene=${s.id}`], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'inherit'] });
    const line = out.split('\n').find((l) => l.startsWith('RESULT '));
    if (!line) throw new Error('pas de résultat pour ' + s.id);
    const r = JSON.parse(line.slice(7)) as Result; rs.push(r);
    process.stderr.write(`   moy ${f(r.meanMm)} mm, max ${f(r.maxMm)} mm, ${r.cotes.map((k) => sg(k.err)).join(' ')} — ${f(r.seconds.total, 0)} s, ${Math.round(r.peakRssMB)} Mo\n`);
  }
  writeFileSync('docs/PRECISION.md', report(rs));
  writeFileSync('out/precision.json', JSON.stringify(rs, null, 2));
  console.log('docs/PRECISION.md écrit');
}
main().catch((e) => { console.error(e); process.exit(1); });
