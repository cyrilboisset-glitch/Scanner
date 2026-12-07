import { h, button, toast, fmt, confirmDialog } from '../lib/dom';
import { CamView, Loop } from '../lib/camview';
import { liveWorker, heavyWorker } from '../lib/workerClient';
import { calibrations, requestPersistence } from '../lib/storage';
import { calibrationKey, type Intrinsics } from '@core/camera/model';
import { calibrationCoverage } from '@core/camera/calibrate';
import { Voice } from '../lib/camera';
import { settings } from '../lib/storage';
import type { DetectResult } from '../worker/protocol';
import type { Mounted } from '../main';

const MIN_VIEWS = 15, MAX_VIEWS = 25, COLS = 6;
interface View { board: number[]; image: number[]; n: number; feat: number[] }

/** Descripteur de pose de la mire (position, échelle, inclinaison) pour mesurer la diversité des vues. */
function feature(ch: NonNullable<DetectResult['charuco']>, w: number, hgt: number): number[] | null {
  const pos = new Map<number, [number, number]>();
  ch.ids.forEach((id, k) => pos.set(id, [ch.image[2 * k], ch.image[2 * k + 1]]));
  let si = 0, ni = 0, sj = 0, nj = 0, cx = 0, cy = 0;
  for (const [id, p] of pos) {
    cx += p[0]; cy += p[1];
    const r = pos.get(id + 1); if (r && (id % COLS) < COLS - 1) { si += Math.hypot(r[0] - p[0], r[1] - p[1]); ni++; }
    const d = pos.get(id + COLS); if (d) { sj += Math.hypot(d[0] - p[0], d[1] - p[1]); nj++; }
  }
  if (!ni || !nj) return null;
  si /= ni; sj /= nj;
  const n = pos.size;
  // direction moyenne des axes i et j (pour le cisaillement)
  let ax = 0, ay = 0, bx = 0, by = 0;
  for (const [id, p] of pos) { const r = pos.get(id + 1); if (r && (id % COLS) < COLS - 1) { ax += r[0] - p[0]; ay += r[1] - p[1]; } const d = pos.get(id + COLS); if (d) { bx += d[0] - p[0]; by += d[1] - p[1]; } }
  const cosA = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1);
  return [cx / n / w, cy / n / hgt, Math.log(Math.sqrt(si * sj) / w) * 0.5, Math.log(si / sj) * 1.5, cosA * 1.5];
}
const dist = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]));

export default async function calibration(): Promise<Mounted> {
  const cv = new CamView();
  const voice = new Voice(); voice.enabled = (await settings.get()).voice;
  const views: View[] = [];
  let sizeW = 0, sizeH = 0;
  let auto = true, busy = false, started = false;
  let lastCentroid: [number, number] | null = null, stableSince = 0;
  const counter = h('div', { class: 'bar' });
  const bar = h('div', { class: 'bar-fill' }); const barLabel = h('div', { class: 'bar-label' }, '0 vue'); counter.append(bar, barLabel);
  const cover = h('canvas', { width: 160, height: 120, style: 'width:160px;height:120px;border:1px solid var(--line);border-radius:8px;background:var(--bg)' }) as HTMLCanvasElement;
  const result = h('div');
  const startBtn = button('Démarrer la caméra', async () => {
    try { startBtn.disabled = true; await cv.start(); started = true; startBtn.classList.add('hide'); actionRow.classList.remove('hide'); loop.start(); toast('Caméra prête. Présentez la mire.', 'ok', 2000); }
    catch (e) { toast((e as Error).message, 'error'); startBtn.disabled = false; }
  }, 'primary big');
  const computeBtn = button('Calculer l’étalonnage', () => compute(), 'primary');
  const autoBox = h('input', { type: 'checkbox', checked: true, on: { change: () => { auto = autoBox.checked; } } }) as HTMLInputElement;
  const actionRow = h('div', { class: 'row hide' }, button('Prendre cette vue', () => capture(true), ''), computeBtn, button('Recommencer', () => reset(), 'ghost'), h('label', { class: 'check' }, autoBox, 'Prise automatique'));
  computeBtn.disabled = true;

  function reset() { views.length = 0; update(); result.replaceChildren(); }
  function update() {
    const f = Math.min(1, views.length / MIN_VIEWS);
    bar.style.width = `${f * 100}%`; barLabel.textContent = `${views.length} vue(s) — objectif ${MIN_VIEWS} à ${MAX_VIEWS}`;
    computeBtn.disabled = views.length < 8;
    const g = cover.getContext('2d')!; g.clearRect(0, 0, 160, 120);
    if (sizeW) {
      const cov = calibrationCoverage(views.map((v) => ({ board: Float64Array.from(v.board), image: Float64Array.from(v.image) })), sizeW, sizeH);
      for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) { g.fillStyle = cov.cells[y * 4 + x] ? 'rgba(61,220,132,.6)' : 'rgba(255,255,255,.07)'; g.fillRect(x * 40 + 1, y * 40 + 1, 38, 38); }
    }
  }
  const frameMsg = (t: string | null) => cv.say(t);

  async function capture(manual: boolean) {
    if (busy || !started || views.length >= MAX_VIEWS) return;
    busy = true;
    try {
      const full = await cv.cam.grabFullRGBA();
      const res = await liveWorker.call<DetectResult>('detect', { rgba: full.rgba, w: full.w, h: full.h, boardKind: 'charuco', charuco: true, maxSide: 2000 }, { transfer: [full.rgba.buffer] }).promise;
      const ch = res.charuco;
      if (!ch || ch.ids.length < 10) { if (manual) toast('Mire non reconnue sur cette image : rapprochez-la, évitez les reflets.', 'error'); return; }
      if (sizeW && (sizeW !== full.w || sizeH !== full.h)) { toast('La résolution a changé : recommencez l’étalonnage.', 'error'); return; }
      sizeW = full.w; sizeH = full.h;
      const feat = feature(ch, full.w, full.h);
      if (!feat) return;
      views.push({ board: ch.board, image: ch.image, n: ch.ids.length, feat });
      update(); voice.say(`Vue ${views.length} enregistrée`, 1500);
      if (views.length >= MAX_VIEWS) toast('25 vues : vous pouvez calculer.', 'ok');
    } catch (e) { toast((e as Error).message, 'error'); } finally { busy = false; }
  }

  const loop = new Loop(async () => {
    if (busy) return;
    const f = cv.cam.grabSmall(1280); if (!f) return;
    const res = await liveWorker.call<DetectResult>('detect', { rgba: f.rgba, w: f.w, h: f.h, boardKind: 'charuco', charuco: true, maxSide: 1280 }, { transfer: [f.rgba.buffer] }).promise;
    const sc = 1 / f.scale;
    const n = res.charuco?.ids.length ?? 0;
    cv.draw((g) => {
      g.lineWidth = Math.max(2, cv.cam.width / 400); g.strokeStyle = n >= 12 ? '#3ddc84' : '#ffb020';
      for (const c of res.corners) { g.beginPath(); for (let i = 0; i < 4; i++) { const x = c[2 * i] * sc, y = c[2 * i + 1] * sc; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.closePath(); g.stroke(); }
      g.fillStyle = '#4cc3ff'; if (res.charuco) for (let k = 0; k < res.charuco.ids.length; k++) { g.beginPath(); g.arc(res.charuco.image[2 * k] * sc, res.charuco.image[2 * k + 1] * sc, Math.max(3, cv.cam.width / 300), 0, 7); g.fill(); }
    });
    cv.setHud([[`${res.nMarkers} repères`, res.nMarkers >= 6 ? 'ok' : 'warn'], [`${n} coins`, n >= 20 ? 'ok' : n >= 10 ? 'warn' : 'err'], [`${views.length}/${MIN_VIEWS}+ vues`, views.length >= MIN_VIEWS ? 'ok' : '']]);
    if (n < 10) { frameMsg(res.nMarkers ? 'Rapprochez la mire ou améliorez la lumière' : 'Présentez la mire à la caméra'); stableSince = 0; lastCentroid = null; return; }
    // stabilité
    const cx = res.charuco!.image.filter((_, i) => i % 2 === 0).reduce((a, b) => a + b, 0) / n * sc, cy = res.charuco!.image.filter((_, i) => i % 2 === 1).reduce((a, b) => a + b, 0) / n * sc;
    const moved = lastCentroid ? Math.hypot(cx - lastCentroid[0], cy - lastCentroid[1]) / cv.cam.width : 1;
    lastCentroid = [cx, cy];
    const now = performance.now();
    if (moved > 0.006) stableSince = now;
    const feat = feature({ ids: res.charuco!.ids, board: res.charuco!.board, image: res.charuco!.image.map((v) => v * sc) }, cv.cam.width, cv.cam.height);
    const novel = feat ? views.every((v) => dist(v.feat, feat) > 0.12) : false;
    const stable = now - stableSince > 450;
    if (views.length >= MAX_VIEWS) { frameMsg('25 vues : calculez l’étalonnage'); return; }
    if (!novel) { frameMsg(views.length ? 'Déjà prise : inclinez la mire, changez la distance ou déplacez-la vers un coin' : 'Immobilisez la mire'); return; }
    if (!stable) { frameMsg('Ne bougez plus…'); return; }
    frameMsg('Parfait, capture…');
    if (auto) await capture(false);
  }, 150);

  async function compute() {
    if (views.length < 8) return;
    computeBtn.disabled = true; loop.stop(); result.replaceChildren(h('p', null, 'Calcul en cours…'));
    try {
      const r = await heavyWorker.call<{ K: Intrinsics; rms: number; perView: { rms: number; n: number; kept: boolean }[]; usedViews: number; warnings: string[] } | null>('calibrate', { views: views.map((v) => ({ board: v.board, image: v.image })), w: sizeW, h: sizeH }).promise;
      if (!r) { result.replaceChildren(h('div', { class: 'card err' }, 'Le calcul a échoué : vues insuffisantes ou trop semblables. Recommencez en variant l’inclinaison et la position de la mire.')); computeBtn.disabled = false; loop.start(); return; }
      const mode = cv.cam.mode;
      const fov = (2 * Math.atan(sizeW / (2 * r.K.fx)) * 180) / Math.PI;
      const q = r.rms < 0.5 ? ['ok', 'Excellent'] : r.rms < 1 ? ['ok', 'Correct'] : ['err', 'Insuffisant'];
      result.replaceChildren(h('div', { class: 'card ' + (r.rms < 1 ? 'okc' : 'err') },
        h('h3', { style: 'margin-top:0' }, 'Rapport d’étalonnage ', h('span', { class: 'badge ' + q[0] }, q[1])),
        h('table', null, h('tbody', null,
          h('tr', null, h('td', null, 'Erreur de reprojection (RMS)'), h('td', { class: 'num' }, `${fmt(r.rms, 3)} px`)),
          h('tr', null, h('td', null, 'Focale'), h('td', { class: 'num' }, `${fmt(r.K.fx, 1)} px (champ horizontal ${fmt(fov, 1)}°)`)),
          h('tr', null, h('td', null, 'Point principal'), h('td', { class: 'num' }, `${fmt(r.K.cx, 1)} ; ${fmt(r.K.cy, 1)}`)),
          h('tr', null, h('td', null, 'Distorsion k1, k2'), h('td', { class: 'num' }, `${fmt(r.K.k1, 4)} ; ${fmt(r.K.k2, 4)}`)),
          h('tr', null, h('td', null, 'Vues utilisées'), h('td', { class: 'num' }, `${r.usedViews} / ${views.length}`)),
          h('tr', null, h('td', null, 'Résolution / mode'), h('td', { class: 'num' }, `${sizeW}×${sizeH} / ${mode === 'photo' ? 'photo' : 'vidéo'}`)))),
        r.warnings.length ? h('ul', { class: 'tight' }, r.warnings.map((w) => h('li', null, w))) : null,
        h('details', null, h('summary', null, 'Détail par vue'), h('table', null, h('thead', null, h('tr', null, ['Vue', 'Coins', 'RMS (px)', 'Retenue'].map((t) => h('th', null, t)))),
          h('tbody', null, r.perView.map((p, i) => h('tr', null, h('td', null, String(i + 1)), h('td', { class: 'num' }, String(p.n / 1)), h('td', { class: 'num' }, fmt(p.rms, 3)), h('td', null, p.kept ? 'oui' : 'non')))))),
        h('div', { class: 'row' },
          button('Enregistrer cet étalonnage', async () => {
            const key = calibrationKey(sizeW, sizeH, mode);
            const old = await calibrations.get(key);
            if (old && !(await confirmDialog('Remplacer l’étalonnage existant ?', `Un étalonnage ${sizeW}×${sizeH} (${mode === 'photo' ? 'photo' : 'vidéo'}) existe déjà (erreur ${fmt(old.rms)} px).`, 'Remplacer'))) return;
            await calibrations.put({ key, width: sizeW, height: sizeH, mode, K: r.K, rms: r.rms, views: r.usedViews, date: Date.now(), device: cv.report?.label ?? 'caméra' });
            requestPersistence();
            toast('Étalonnage enregistré pour ' + `${sizeW}×${sizeH} (${mode === 'photo' ? 'photo' : 'vidéo'})`, 'ok'); location.hash = '#/accueil';
          }, 'primary'),
          button('Recommencer', () => { reset(); loop.start(); computeBtn.disabled = false; }, 'ghost'))));
    } catch (e) { result.replaceChildren(h('div', { class: 'card err' }, (e as Error).message)); computeBtn.disabled = false; }
  }
  update();

  const el = h('div', null,
    h('div', { class: 'card' }, h('p', { style: 'margin-top:0' }, 'Imprimez la mire ChArUco (', h('a', { href: '#/planche' }, 'Planches de repères'), '), collez-la à plat sur un support rigide. Réglez la résolution et le mode que vous utiliserez pour scanner : l’étalonnage est enregistré par résolution et par mode (photo / vidéo).')),
    cv.el, cv.controls,
    startBtn,
    h('div', { class: 'row' }, h('div', { class: 'grow' }, counter, h('p', { class: 'muted', style: 'margin:0' }, 'Déplacez et inclinez la mire (±30°) : coins de l’image, près et loin. La prise est automatique quand la vue est nette et nouvelle.')), cover),
    actionRow, result);
  return { el, destroy() { loop.stop(); cv.stop(); liveWorker.terminate(); heavyWorker.terminate(); } };
}
