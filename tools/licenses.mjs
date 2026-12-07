// Génère THIRD_PARTY_LICENSES.txt : licences des dépendances d'exécution (embarquées dans l'application) et rappel du reste.
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const seen = new Map();
function visit(name, from) {
  if (seen.has(name)) return;
  const dir = join(root, 'node_modules', name);
  const pj = join(dir, 'package.json');
  if (!existsSync(pj)) { seen.set(name, { missing: true }); return; }
  const p = JSON.parse(readFileSync(pj, 'utf8'));
  let text = '';
  const f = readdirSync(dir).find((x) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(x));
  if (f) text = readFileSync(join(dir, f), 'utf8').trim();
  seen.set(name, { version: p.version, license: typeof p.license === 'string' ? p.license : p.license?.type ?? 'inconnue', homepage: p.homepage ?? p.repository?.url ?? '', text, from });
  for (const d of Object.keys(p.dependencies ?? {})) visit(d, name);
}
for (const d of Object.keys(pkg.dependencies ?? {})) visit(d, 'application');

let out = `LICENCES DES COMPOSANTS TIERS\n=============================\n\nScanner 3D est distribué sous licence MIT (voir LICENSE).\nL'application embarque les composants suivants (dépendances d'exécution). Aucune donnée n'est envoyée sur Internet.\n\n`;
for (const [name, v] of [...seen].sort()) {
  if (v.missing) { out += `* ${name} : non installé\n\n`; continue; }
  out += `────────────────────────────────────────\n${name} ${v.version} — licence ${v.license}\n${v.homepage}\n\n${v.text || '(texte de licence non fourni dans le paquet)'}\n\n`;
}
out += `────────────────────────────────────────\nOutils de développement (non embarqués) : TypeScript (Apache-2.0), Vite (MIT), Vitest (MIT), ESLint (MIT), Playwright (Apache-2.0), jpeg-js (BSD-3-Clause), tsx (MIT).\n\nCode original du projet (ArUco/ChArUco, étalonnage, PnP, segmentation, enveloppe visuelle, marching tetrahedra, PDF, E/S de formats) : écrit pour ce projet, sans reprise de code OpenCV.\n`;
writeFileSync(join(root, 'THIRD_PARTY_LICENSES.txt'), out);
console.log(`THIRD_PARTY_LICENSES.txt écrit (${seen.size} paquet(s)).`);
