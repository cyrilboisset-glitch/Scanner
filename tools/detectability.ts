/**
 * Simulation de détectabilité des repères : taille (mm) × nombre de bits × distance × élévation.
 * Sert à justifier la géométrie de la planche podium (docs/DETECTABILITE.md).
 *   node --import tsx tools/detectability.ts
 */
import { writeFileSync } from 'node:fs';
import { makeRingBoard, markerCornersBoard, type Board } from '../core/src/aruco/board';
import { getDictionary } from '../core/src/aruco/dictionary';
import { detectMarkers } from '../core/src/aruco/detect';
import { boardCorrespondences } from '../core/src/aruco/board';
import { cameraCenter, projectPoint, transformPoint } from '../core/src/camera/model';
import { solvePlanarPose } from '../core/src/camera/pnp';
import { phoneCamera, lookAtPose, orbitEye } from '../core/src/synth/cameras';
import { render } from '../core/src/synth/render';
import { rgbToGray } from '../core/src/image/gray';

const W = 960, H = 720;
const K = phoneCamera(W, H, 0.8, true);
const sizes = [10, 12, 14, 16, 20];
const bitsList: (4 | 5)[] = [4, 5];
const dists = [200, 260, 330, 420];
const els = [20, 35, 55, 75];
const rotations = [0, 11, 22];

function visibleIds(board: Board, pose: ReturnType<typeof lookAtPose>): number[] {
  const out: number[] = [];
  for (const m of board.markers) {
    const c = markerCornersBoard(m);
    let ok = true;
    for (let k = 0; k < 4; k++) { const p = transformPoint(pose, [c[2 * k], c[2 * k + 1], 0]); const [u, v] = projectPoint(K, pose, [c[2 * k], c[2 * k + 1], 0]); if (p[2] < 10 || u < 2 || v < 2 || u > W - 3 || v > H - 3) ok = false; }
    if (ok) out.push(m.id);
  }
  return out;
}

interface Cell { size: number; bits: number; dist: number; el: number; rate: number; fp: number; posErr: number; n: number }
const cells: Cell[] = [];
for (const bits of bitsList) for (const size of sizes) {
  const board: Board = { ...makeRingBoard({ markerSize: size }), bits };
  const dict = getDictionary(bits);
  for (const dist of dists) for (const el of els) {
    let exp = 0, hit = 0, fp = 0, perr = 0, pn = 0;
    for (const rot of rotations) {
      const eye = orbitEye(40 + rot * 7, el, dist, [0, 0, 5]);
      const pose = lookAtPose(eye, [0, 0, 5]);
      const r = render({ board, worldRotZ: (rot * Math.PI) / 180 }, { K, pose, noise: 2, blur: 0.9, distort: true, shadows: false, seed: rot + 3, ss: 2 });
      const g = rgbToGray({ data: r.rgb, width: r.width, height: r.height, channels: 3 });
      const dets = detectMarkers(g, dict, { maxSide: 1600 });
      const vis = new Set(visibleIds(board, pose));
      // la rotation du plateau (worldRotZ) fait tourner planche + objet ; pose vérité reste valable en repère planche
      exp += vis.size;
      for (const d of dets) { if (vis.has(d.id)) hit++; else fp++; }
      const c = boardCorrespondences(board, dets);
      if (c.markers >= 3) { const sol = solvePlanarPose(K, c); if (sol) { const a = cameraCenter(sol.pose), b = cameraCenter(pose); perr += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); pn++; } }
    }
    cells.push({ size, bits, dist, el, rate: exp ? hit / exp : NaN, fp, posErr: pn ? perr / pn : NaN, n: exp });
  }
}
const pct = (v: number) => (Number.isFinite(v) ? `${Math.round(v * 100)} %` : '—');
let md = `# Détectabilité des repères (simulation)\n\nGénéré par \`tools/detectability.ts\` — caméra simulée ${W}×${H} (focale 0,8×largeur, distorsion k1=−0,03), bruit gaussien σ=2, flou σ=0,9 px, anneau de 16 repères à R = 60 mm, ${rotations.length} rotations de plateau par cellule. Taux = repères entièrement visibles correctement identifiés / repères entièrement visibles. FP = identifiants faux ou hors vue (total).\n\n`;
for (const bits of bitsList) {
  md += `## Repères ${bits}×${bits}\n\n| Taille | Élév. \\ Distance | ${dists.map((d) => d + ' mm').join(' | ')} |\n|---|---|${dists.map(() => '---:').join('|')}|\n`;
  for (const size of sizes) for (const el of els) md += `| ${size} mm | ${el}° | ${dists.map((d) => { const c = cells.find((x) => x.size === size && x.bits === bits && x.dist === d && x.el === el)!; return `${pct(c.rate)}${c.fp ? ` (FP ${c.fp})` : ''}`; }).join(' | ')} |\n`;
  md += `\n`;
}
const score = (size: number, bits: number) => { const cs = cells.filter((c) => c.size === size && c.bits === bits && c.dist <= 330 && c.el >= 20); return cs.reduce((a, c) => a + (Number.isFinite(c.rate) ? c.rate : 0), 0) / cs.length; };
md += `## Synthèse (distances ≤ 330 mm, toutes élévations)\n\n| Taille | 4×4 | 5×5 |\n|---|---:|---:|\n${sizes.map((s) => `| ${s} mm | ${pct(score(s, 4))} | ${pct(score(s, 5))} |`).join('\n')}\n\n`;
md += `Erreur moyenne de position caméra (PnP, mm) à 260 mm, élévation 35°, repères de 14 mm 4×4 : ${(() => { const c = cells.find((x) => x.size === 14 && x.bits === 4 && x.dist === 260 && x.el === 35)!; return Number.isFinite(c.posErr) ? c.posErr.toFixed(2).replace('.', ',') : 'n/d'; })()}.\n\n`;
md += `**Choix retenu :** 16 repères 4×4 de 14 mm. Les repères 4×4 plus gros sont mieux détectés en limite de résolution (cellules plus grandes en pixels) ; 14 mm est le plus grand carré qui tient dans l'anneau de R = 60 mm sans empiéter sur la zone libre Ø90 mm ni se toucher (16 repères → pas d'arc de 23,6 mm). Les repères 5×5 de même taille perdent en détectabilité à distance (cellules plus petites) : réservés à la planche A4 (repères de 20 mm).\n`;
writeFileSync('docs/DETECTABILITE.md', md);
console.log('docs/DETECTABILITE.md écrit');
