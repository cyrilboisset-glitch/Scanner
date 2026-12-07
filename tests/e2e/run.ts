/**
 * Tests de bout en bout (Playwright + Chromium, caméra simulée par fichier MJPEG).
 * Usage : npm run build && npm run test:e2e [-- --only=calib,capture,photos,tools]
 * Écrit out/e2e/results.json (mesures utilisées par docs/PRECISION.md).
 */
import { chromium, type BrowserContext, type Page } from 'playwright';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { makeCalibVideo, makeScanVideo, fakeTrueIntrinsics, FAKE_W, FAKE_H } from '../../tools/fakecam';
import { readSTL } from '../../core/src/io/stl';
import { footprintRect } from '../../core/src/mesh/measure';
import { boundingBox, meshVolume } from '../../core/src/mesh/mesh';
import { meshHealth } from '../../core/src/mesh/clean';
import { makeRingBoard } from '../../core/src/aruco/board';
import { makeSyntheticScan } from '../../core/src/synth/dataset';
import { boxMesh, transformMesh } from '../../core/src/mesh/mesh';
import { ZONE_TINT } from '../../core/src/pdf/boardsPdf';
import jpeg from 'jpeg-js';

const URL_ = 'http://127.0.0.1:4173/';
const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7).split(',').filter(Boolean);
const want = (k: string) => only.length === 0 || only.includes(k);
const results: Record<string, unknown> = {};
const failures: string[] = [];
mkdirSync('out/e2e', { recursive: true });

let step = 0;
async function check(name: string, fn: () => Promise<void>, page?: Page) {
  const t = Date.now(); step++;
  try { await fn(); console.log(`  ✓ ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`); }
  catch (e) {
    console.log(`  ✗ ${name} : ${(e as Error).message.split('\n')[0]}`); failures.push(name);
    if (page) await page.screenshot({ path: `out/e2e/echec-${step}.png` }).catch(() => undefined);
    throw e;
  }
}

async function launch(video: string | null, dir: string): Promise<{ ctx: BrowserContext; page: Page; errors: string[] }> {
  const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
  if (video) args.push(`--use-file-for-fake-video-capture=${video}`);
  const ctx = await chromium.launchPersistentContext(dir, { headless: true, args, viewport: { width: 430, height: 900 }, acceptDownloads: true, permissions: ['camera'], serviceWorkers: 'allow' });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page, errors };
}
const go = async (page: Page, route: string) => { await page.goto(URL_ + '#/' + route); await page.waitForTimeout(250); };
const btn = (page: Page, re: RegExp | string) => page.getByRole('button', { name: re }).first();
async function download(page: Page, click: () => Promise<void>): Promise<Buffer> {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), click()]);
  const p = await d.path(); return readFileSync(p!);
}
const stlInfo = (buf: Buffer) => { const m = readSTL(new Uint8Array(buf)); const bb = boundingBox(m); const fp = footprintRect(m); return { m, bb, fp, health: meshHealth(m), size: [0, 1, 2].map((k) => bb.max[k] - bb.min[k]) }; };
const num = (s: string) => parseFloat(s.replace(/\s/g, '').replace(',', '.'));
const text = (page: Page) => page.locator('main').innerText();

async function setIDB(page: Page, key: string, value: unknown) {
  await page.evaluate(async ([k, v]) => {
    await new Promise<void>((res, rej) => { const r = indexedDB.open('scanner3d', 1); r.onupgradeneeded = () => { for (const s of ['kv', 'blobs']) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); }; r.onsuccess = () => { const tx = r.result.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k as string); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }; r.onerror = () => rej(r.error); });
  }, [key, value] as const);
}

async function getIDB(page: Page, key: string): Promise<unknown> {
  return page.evaluate(async (k) => new Promise((res, rej) => { const r = indexedDB.open('scanner3d', 1); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }; r.onerror = () => rej(r.error); }), key);
}

async function main() {
  // serveur de prévisualisation du build
  if (!existsSync('dist/index.html')) throw new Error('Lancez d’abord « npm run build ».');
  const srv: ChildProcess = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 2500));
  try {
    mkdirSync('out/fake', { recursive: true });
    if (want('calib') && !existsSync('out/fake/calib.mjpeg')) { console.log('Génération de la vidéo d’étalonnage simulée…'); makeCalibVideo(); }
    if (want('capture') && !existsSync('out/fake/scan.mjpeg')) { console.log('Génération de la vidéo de scan simulée…'); makeScanVideo(); }
    const profile = 'out/e2e/profile';
    if (want('calib')) rmSync(profile, { recursive: true, force: true });

    if (want('calib')) {
      console.log('\n[1] Étalonnage avec la caméra simulée');
      const { ctx, page, errors } = await launch('out/fake/calib.mjpeg', profile);
      try {
        await go(page, 'accueil');
        await check('page d’accueil en français', async () => { const t = await text(page); if (!/Étalonner la caméra/.test(t)) throw new Error('accueil inattendu'); }, page);
        await go(page, 'calibration');
        await btn(page, /Démarrer la caméra/).click();
        await check('au moins 15 vues prises automatiquement', async () => { await page.waitForFunction(() => { const m = document.querySelector('.bar-label')?.textContent?.match(/^(\d+) vue/); return !!m && +m[1] >= 15; }, null, { timeout: 120000 }); }, page);
        await btn(page, /Calculer l.étalonnage/).click();
        await check('rapport d’étalonnage', async () => {
          await page.getByText(/Rapport d.étalonnage/).waitFor({ timeout: 60000 });
          const t = await text(page);
          const f = num((t.match(/Focale\s+([\d\s,]+) px/) ?? [])[1] ?? 'NaN'); const rms = num((t.match(/\(RMS\)\s+([\d,]+) px/) ?? [])[1] ?? 'NaN');
          const Kt = fakeTrueIntrinsics();
          results.calibration = { focalTrue: Kt.fx, focalMeasured: f, rmsPx: rms, errPct: ((f - Kt.fx) / Kt.fx) * 100 };
          if (!(rms < 1)) throw new Error('RMS trop élevé : ' + rms);
          if (Math.abs(f - Kt.fx) / Kt.fx > 0.03) throw new Error(`focale ${f} vs ${Kt.fx}`);
        }, page);
        await btn(page, /Enregistrer cet étalonnage/).click();
        await check('étalonnage enregistré (par résolution et mode)', async () => { await page.waitForURL(/#\/accueil/); await page.waitForTimeout(400); const t = await text(page); if (!/1 étalonnage\(s\) enregistré/.test(t)) throw new Error(t.slice(0, 300)); }, page);
        await check('aucune erreur console', async () => { if (errors.length) throw new Error(errors.join(' | ')); });
      } finally { await ctx.close(); }
    }

    if (want('capture')) {
      console.log('\n[2] Capture en direct (podium) → traitement → STL');
      const { ctx, page, errors } = await launch('out/fake/scan.mjpeg', profile);
      try {
        await go(page, 'reglages');
        await check('réglage « zone colorée »', async () => { await page.getByLabel(/Zone centrale colorée/).check({ timeout: 8000 }); }, page);
        await go(page, 'capture');
        await btn(page, /Démarrer la caméra/).click();
        await check('étalonnage exact reconnu pour 640×480 vidéo', async () => { await page.getByText(/Étalonnage : 640×480 \(vidéo\)/).waitFor({ timeout: 20000 }); }, page);
        await check('repères détectés en direct', async () => { await page.waitForFunction(() => /\d+ repères/.test(document.querySelector('.hud')?.textContent ?? '') && /reproj/.test(document.querySelector('.hud')?.textContent ?? ''), null, { timeout: 20000 }); }, page);
        await btn(page, /Démarrer la capture/).click();
        let n = 0;
        await check('≥ 95 images enregistrées automatiquement (2 tours en spirale 18° → 62°)', async () => {
          await page.waitForFunction(() => +((document.querySelector('main p b') as HTMLElement | null)?.textContent ?? '0') >= 95, null, { timeout: 150000 });
          n = +((await page.locator('main p b').first().textContent()) ?? '0'); results.captureFrames = n;
        }, page);
        await btn(page, /Terminer et traiter/).click();
        await page.getByRole('button', { name: 'OK' }).click();
        await check('page de traitement affichée', async () => { await page.waitForURL(/#\/traitement\//, { timeout: 20000 }); await page.locator('select[aria-label="Qualité"]').waitFor({ timeout: 10000 }).catch(async (e) => { throw new Error((await text(page)).slice(0, 300) + ' / ' + e.message); }); }, page);
        await page.selectOption('select[aria-label="Qualité"]', 'rapide');
        const t0 = Date.now();
        await btn(page, /Lancer le traitement/).click();
        await check('reconstruction terminée', async () => { await page.getByRole('heading', { name: 'Résultat' }).waitFor({ timeout: 300000 }); results.processSeconds = (Date.now() - t0) / 1000; }, page);
        await check('contrôle du détourage : ouverture d’une vue', async () => {
          for (const n of [3, 25, 50]) { await page.getByRole('button', { name: new RegExp(`^Vue ${n}$`) }).click(); await page.locator('canvas').last().waitFor(); await page.waitForTimeout(400); await page.locator('canvas').last().screenshot({ path: `out/e2e/masque-${n}.png` }); }
        }, page);
        await page.getByRole('link', { name: /Voir, éditer, exporter/ }).click();
        await page.waitForURL(/#\/resultat\//); await page.locator('.viewer canvas').waitFor();
        let stl: Buffer = Buffer.alloc(0);
        await check('export STL binaire', async () => { await page.selectOption('select[aria-label="Format"]', 'stl'); stl = await download(page, () => btn(page, /Exporter \/ partager/).click()); if (stl.length < 1000) throw new Error('STL trop petit'); }, page);
        await check('bibliothèque : export du paquet de capture (rejouable hors navigateur)', async () => {
          await go(page, 'bibliotheque');
          await page.getByText(/Captures \(/).waitFor({ timeout: 10000 });
          const z = await download(page, () => btn(page, /Exporter le paquet/).first().click());
          writeFileSync('out/e2e/capture-package.zip', z); writeFileSync('out/e2e/capture-calib.json', JSON.stringify(await getIDB(page, 'calib/640x480-video'))); results.capturePackageBytes = z.length;
        }, page);
        await check('STL : étanche, cote horizontale 30 mm ± 1,5, hauteur 29–40 mm (surestimation connue du dessus)', async () => {
          writeFileSync('out/e2e/capture.stl', stl);
          const i = stlInfo(stl);
          results.captureScan = { footprint: [i.fp.length, i.fp.width], height: i.fp.height, watertight: i.health.watertight, triangles: i.health.triangles, volumeMm3: Math.abs(meshVolume(i.m)) };
          if (!i.health.watertight) throw new Error('non étanche');
          if (Math.abs(i.fp.length - 30) > 1.5 || Math.abs(i.fp.width - 30) > 1.5) throw new Error(`empreinte ${i.fp.length.toFixed(2)}×${i.fp.width.toFixed(2)}`);
          if (i.fp.height < 29 || i.fp.height > 40) throw new Error('hauteur ' + i.fp.height.toFixed(1));
        }, page);
        await check('aucune erreur console', async () => { if (errors.length) throw new Error(errors.join(' | ')); });
      } finally { await ctx.close(); }
    }

    if (want('photos')) {
      console.log('\n[3] Import de photos → traitement');
      const board = makeRingBoard(); const Kt = fakeTrueIntrinsics();
      const a = 0.5;
      const cube = transformMesh(boxMesh(30, 30, 30), (p) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a), p[2]]);
      const dir = 'out/fake/photos'; mkdirSync(dir, { recursive: true });
      const files: { name: string; mimeType: string; buffer: Buffer }[] = [];
      const frames = makeSyntheticScan({ board, mesh: cube, K: Kt, speckle: 0.25, distort: true, shadows: false, scene: { zoneTint: ZONE_TINT, speckleScale: 1.8 }, turns: [15, 40, 65].map((elevation) => ({ elevation, frames: 12 })), distance: 260, targetZ: 12, ss: 2 });
      frames.forEach((f, i) => { const d = Buffer.alloc(f.width * f.height * 4); for (let p = 0; p < f.width * f.height; p++) { d[4 * p] = f.rgb[3 * p]; d[4 * p + 1] = f.rgb[3 * p + 1]; d[4 * p + 2] = f.rgb[3 * p + 2]; d[4 * p + 3] = 255; } files.push({ name: `photo-${String(i).padStart(3, '0')}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(jpeg.encode({ data: d, width: f.width, height: f.height }, 90).data) }); });
      const { ctx, page, errors } = await launch(null, 'out/e2e/profile-photos');
      try {
        await go(page, 'accueil');
        // étalonnage « photo » 640×480 injecté (vérité de la simulation) : l'import photo ne passe pas par la caméra
        await setIDB(page, 'calib/640x480-photo', { key: '640x480-photo', width: FAKE_W, height: FAKE_H, mode: 'photo', K: Kt, rms: 0.1, views: 20, date: Date.now(), device: 'simulation' });
        await go(page, 'import');
        await page.getByLabel(/zone centrale de la planche est colorée|La planche a une zone centrale colorée/).check();
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'), btn(page, /Choisir des photos/).click()]);
        await chooser.setFiles(files);
        await page.getByRole('button', { name: 'OK' }).click();
        await check('import de 36 photos → page de traitement', async () => { await page.waitForURL(/#\/traitement\//, { timeout: 60000 }); await page.getByText(/Étalonnage exact/).waitFor({ timeout: 15000 }); }, page);
        await page.selectOption('select[aria-label="Qualité"]', 'standard');
        const t0 = Date.now();
        await btn(page, /Lancer le traitement/).click();
        await check('reconstruction (qualité standard)', async () => { await page.getByRole('heading', { name: 'Résultat' }).waitFor({ timeout: 400000 }); results.photosSeconds = (Date.now() - t0) / 1000; }, page);
        await page.getByRole('link', { name: /Voir, éditer, exporter/ }).click();
        await page.locator('.viewer canvas').waitFor();
        let stl: Buffer = Buffer.alloc(0);
        await check('export STL', async () => { stl = await download(page, () => btn(page, /Exporter \/ partager/).click()); }, page);
        await check('cube : cotes horizontales ± 2 mm (surestimation connue de l’enveloppe visuelle), étanche', async () => {
          const i = stlInfo(stl);
          results.photos = { footprint: [+i.fp.length.toFixed(2), +i.fp.width.toFixed(2)], height: +i.fp.height.toFixed(2), watertight: i.health.watertight, triangles: i.health.triangles, seconds: results.photosSeconds };
          if (!i.health.watertight) throw new Error('non étanche');
          if (Math.abs(i.fp.length - 30) > 2 || Math.abs(i.fp.width - 30) > 2) throw new Error(`empreinte ${i.fp.length.toFixed(2)}×${i.fp.width.toFixed(2)}`);
          if (i.fp.height < 29 || i.fp.height > 37) throw new Error('hauteur ' + i.fp.height.toFixed(2));
        }, page);

        // ── édition dans la visionneuse ──
        const readout = async () => (await page.locator('.viewer .vlabel').innerText()).replace(/\s+/g, ' ');
        const z0 = num((/× ([\d,]+) mm/.exec(await readout()) ?? [])[1] ?? 'NaN');
        await check('coupe plane Z (garder en dessous de 20 mm) puis annuler', async () => {
          await page.locator('summary', { hasText: 'Coupe plane' }).click();
          await page.locator('input[aria-label="Position de la coupe (mm)"]').fill('20');
          await page.selectOption('select[aria-label="Côté conservé"]', '-1');
          await btn(page, /^Couper$/).click();
          await page.waitForFunction(() => /× 20,0 mm/.test(document.querySelector('.viewer .vlabel')?.textContent ?? ''), null, { timeout: 15000 });
          await btn(page, /Annuler/).click();
          await page.waitForFunction((z) => new RegExp(`× ${z} mm`).test(document.querySelector('.viewer .vlabel')?.textContent ?? ''), z0.toFixed(1).replace('.', ','), { timeout: 15000 });
        }, page);
        await check('jeu +0,2 mm : le volume augmente et le maillage reste valide', async () => {
          await page.locator('summary', { hasText: 'Jeu / tolérance' }).click();
          const volBefore = num((/Volume\s+([\d\s,]+) cm³/.exec(await text(page)) ?? [])[1] ?? 'NaN');
          await btn(page, /Appliquer le jeu/).click();
          await page.waitForFunction((v) => { const m = /Volume\s+([\d\s,]+) cm³/.exec(document.querySelector('main')?.innerText ?? ''); return !!m && parseFloat(m[1].replace(/\s/g, '').replace(',', '.')) > v; }, volBefore, { timeout: 15000 });
          if (!/prêt à imprimer/.test(await text(page))) throw new Error('maillage non valide après jeu');
        }, page);
        await check('miroir + fusion, orientation, trou (point choisi sur la pièce)', async () => {
          await page.locator('summary', { hasText: 'Miroir' }).click();
          await page.getByLabel(/Fusionner avec l.original/).check();
          await btn(page, /Appliquer le miroir/).click(); await page.waitForTimeout(800);
          await btn(page, /Orienter pour l.impression/).click(); await page.waitForTimeout(800);
          await page.locator('summary', { hasText: 'Trou cylindrique' }).click();
          await btn(page, /Choisir le point du trou/).click();
          await page.locator('.viewer canvas').scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
          const box = (await page.locator('.viewer canvas').boundingBox())!;
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
          await page.getByText(/Point choisi/).waitFor({ timeout: 5000 });
          await btn(page, /^Percer$/).click(); await page.waitForTimeout(800);
          if (!/prêt à imprimer/.test(await text(page))) throw new Error('maillage non valide après édition');
        }, page);
        await check('aucune erreur console', async () => { if (errors.length) throw new Error(errors.join(' | ')); });
      } finally { await ctx.close(); }
    }

    if (want('tools')) {
      console.log('\n[4] Outils : pièces de test, convertisseur, bibliothèque, hors ligne');
      rmSync('out/e2e/profile-tools', { recursive: true, force: true });
      const { ctx, page, errors } = await launch(null, 'out/e2e/profile-tools');
      try {
        await go(page, 'pieces-test');
        await page.getByText('Cube de test 30 mm').waitFor({ timeout: 20000 });
        await check('cube de test : STL 30 × 30 × 30 mm étanche', async () => { const b = await download(page, () => btn(page, /Télécharger STL/).first().click()); const i = stlInfo(b); if (!i.health.watertight || i.size.some((v) => Math.abs(v - 30) > 1e-3)) throw new Error(JSON.stringify(i.size)); }, page);
        await check('cylindre étagé : Ø40 × 30, étanche, avec trous', async () => { const b = await download(page, () => page.getByRole("button", { name: /Télécharger STL/ }).nth(1).click()); const i = stlInfo(b); if (!i.health.watertight || Math.abs(i.size[0] - 40) > 0.05 || Math.abs(i.size[2] - 30) > 1e-3 || i.health.genus !== 1) throw new Error(JSON.stringify([i.size, i.health.genus])); }, page);
        await go(page, 'convertisseur');
        await check('convertisseur : OBJ en cm → STL en mm (20 mm)', async () => {
          const v = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
          const f = [[1, 3, 2], [1, 4, 3], [5, 6, 7], [5, 7, 8], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 4, 8], [3, 8, 7], [4, 1, 5], [4, 5, 8]];
          const obj = v.map((p) => `v ${p.join(' ')}`).concat(f.map((t) => `f ${t.join(' ')}`)).join('\n');
          const [chooser] = await Promise.all([page.waitForEvent('filechooser'), btn(page, /Choisir un fichier/).click()]);
          await chooser.setFiles({ name: 'boite.obj', mimeType: 'text/plain', buffer: Buffer.from(obj) });
          await page.selectOption('select[aria-label="Unité du fichier"]', 'cm');
          await btn(page, /^Convertir$/).click();
          const b = await download(page, () => btn(page, /Exporter en STL/).click());
          const i = stlInfo(b); if (!i.health.watertight || i.size.some((x) => Math.abs(x - 20) > 1e-3)) throw new Error(JSON.stringify(i.size));
        }, page);
        await check('bibliothèque : import d’un modèle puis paquet de capture', async () => {
          await go(page, 'bibliotheque');
          const [chooser] = await Promise.all([page.waitForEvent('filechooser'), btn(page, /Importer un modèle 3D/).click()]);
          const ascii = 'solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid t\n';
          await chooser.setFiles({ name: 'triangle.stl', mimeType: 'model/stl', buffer: Buffer.from(ascii) });
          await page.getByText('triangle', { exact: true }).waitFor({ timeout: 10000 });
        }, page);
        await check('hors ligne : l’application se recharge sans réseau (service worker)', async () => {
          await go(page, 'accueil'); await page.waitForTimeout(1500);
          await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; return !!r.active; });
          await ctx.setOffline(true);
          await page.reload(); await page.waitForTimeout(800);
          if (!/Étalonner la caméra/.test(await text(page))) throw new Error('page non servie hors ligne');
          await go(page, 'outils'); await page.getByText(/Convertisseur de fichiers 3D/).waitFor({ timeout: 5000 });
          await go(page, 'pieces-test'); await page.getByText('Cube de test 30 mm').waitFor({ timeout: 15000 });
          await ctx.setOffline(false);
        }, page);
        await check('aucune erreur console', async () => { if (errors.length) throw new Error(errors.join(' | ')); }, page);
      } finally { await ctx.close(); }
    }
  } finally { srv.kill(); }
  const prev = existsSync('out/e2e/results.json') ? JSON.parse(readFileSync('out/e2e/results.json', 'utf8')) : {};
  writeFileSync('out/e2e/results.json', JSON.stringify({ ...prev, ...results }, null, 2));
  }
main().then(() => { console.log(failures.length ? `\n${failures.length} échec(s)` : '\nTous les contrôles e2e sont passés.'); process.exit(failures.length ? 1 : 0); }).catch((e) => { console.error('\nÉCHEC e2e :', (e as Error).message); process.exit(1); });
