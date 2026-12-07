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
        await page.getByLabel(/Zone centrale colorée/).check();
        await go(page, 'capture');
        await btn(page, /Démarrer la caméra/).click();
        await check('étalonnage exact reconnu pour 640×480 vidéo', async () => { await page.getByText(/Étalonnage : 640×480 \(vidéo\)/).waitFor({ timeout: 20000 }); }, page);
        await check('repères détectés en direct', async () => { await page.waitForFunction(() => /\d+ repères/.test(document.querySelector('.hud')?.textContent ?? '') && /reproj/.test(document.querySelector('.hud')?.textContent ?? ''), null, { timeout: 20000 }); }, page);
        await btn(page, /Démarrer la capture/).click();
        let n = 0;
        await check('≥ 45 images enregistrées automatiquement', async () => {
          await page.waitForFunction(() => +((document.querySelector('main p b') as HTMLElement | null)?.textContent ?? '0') >= 45, null, { timeout: 120000 });
          n = +((await page.locator('main p b').first().textContent()) ?? '0'); results.captureFrames = n;
        }, page);
        await btn(page, /Terminer et traiter/).click();
        await page.getByRole('button', { name: 'OK' }).click();
        await page.waitForURL(/#\/traitement\//);
        await page.selectOption('select[aria-label="Qualité"]', 'rapide');
        const t0 = Date.now();
        await btn(page, /Lancer le traitement/).click();
        await check('reconstruction terminée', async () => { await page.getByRole('heading', { name: 'Résultat' }).waitFor({ timeout: 300000 }); results.processSeconds = (Date.now() - t0) / 1000; }, page);
        await page.getByRole('link', { name: /Voir, éditer, exporter/ }).click();
        await page.waitForURL(/#\/resultat\//); await page.locator('.viewer canvas').waitFor();
        let stl: Buffer = Buffer.alloc(0);
        await check('export STL binaire', async () => { await page.selectOption('select[aria-label="Format"]', 'stl'); stl = await download(page, () => btn(page, /Exporter \/ partager/).click()); if (stl.length < 1000) throw new Error('STL trop petit'); }, page);
        await check('STL : étanche, cote horizontale 30 mm ± 1,5, hauteur plausible', async () => {
          const i = stlInfo(stl);
          results.captureScan = { footprint: [i.fp.length, i.fp.width], height: i.fp.height, watertight: i.health.watertight, triangles: i.health.triangles, volumeMm3: Math.abs(meshVolume(i.m)) };
          if (!i.health.watertight) throw new Error('non étanche');
          if (Math.abs(i.fp.length - 30) > 1.5 || Math.abs(i.fp.width - 30) > 1.5) throw new Error(`empreinte ${i.fp.length.toFixed(2)}×${i.fp.width.toFixed(2)}`);
          if (i.fp.height < 25 || i.fp.height > 38) throw new Error('hauteur ' + i.fp.height.toFixed(1));
        });
        await check('aucune erreur console', async () => { if (errors.length) throw new Error(errors.join(' | ')); });
      } finally { await ctx.close(); }
    }
  } finally { srv.kill(); }
  writeFileSync('out/e2e/results.json', JSON.stringify(results, null, 2));
  void FAKE_W; void FAKE_H; void makeRingBoard; void makeSyntheticScan; void boxMesh; void transformMesh; void ZONE_TINT; void jpeg; void setIDB;
}
main().then(() => { console.log(failures.length ? `\n${failures.length} échec(s)` : '\nTous les contrôles e2e sont passés.'); process.exit(failures.length ? 1 : 0); }).catch((e) => { console.error('\nÉCHEC e2e :', (e as Error).message); process.exit(1); });
